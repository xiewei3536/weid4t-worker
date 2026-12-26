/**
 * 偉電視（WeiTV）管理中心 — 照顧：定時提醒、作息、報平安
 * ----------------------------------------------------------------
 * 定時提醒：時間到了，電視畫面跳出大字卡（吃藥、量血壓…），按「OK」收起來，管理中心看得到幾點按的。
 *   設定存在 config.reminders；下發給盒子的只有「這台要顯示的」那幾則。時間由盒子自己看，斷線也照樣提醒。
 * 作息：盒子心跳本來就會寫紀錄，順手把「今天幾點開電視、看了幾分鐘、哪幾個小時有開」一起記下來（不多花 KV 寫入）。
 * 報平安：平常這個時間早就開電視了、今天卻一直沒開 → 通知管理員（每台自己開關）。
 */

import { parseIntOr, taipeiParts } from "./lib.js";

export const REMINDER_MAX = 30;
/** 作息留幾天 */
export const DAYS_KEEP = 14;
/** 一天從凌晨 4 點算起：半夜一兩點還在看，算前一天，才不會把「今天第一次開電視」記成半夜 */
const DAY_START_MS = 4 * 3600000;
/** 兩次紀錄隔太久＝中間關過電視，那段不算收看時間 */
const GAP_MS = 16 * 60000;
/** 要累積幾天的作息才敢說「平常幾點開」 */
export const CARE_MIN_DAYS = 4;
/** 比平常晚多久還沒開就通知 */
export const CARE_LATE_MIN = 120;

/* ────────────────────────── 定時提醒 ────────────────────────── */

export function newReminderId() {
  const a = new Uint8Array(5);
  crypto.getRandomValues(a);
  return "r" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

const cleanText = (s) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const cleanDays = (s) => {
  const out = [...new Set(String(s == null ? "" : s).replace(/[^1-7]/g, "").split(""))].sort().join("");
  return out;
};

/** 一則提醒整理成標準格式；內容不完整回 null */
export function cleanReminder(r) {
  if (!r || typeof r !== "object") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(r.hm || "").trim());
  const text = cleanText(r.text);
  const days = cleanDays(r.days == null ? "1234567" : r.days);
  if (!m || !text || !days) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  const to = (Array.isArray(r.to) ? r.to : []).map(String).filter((x) => /^[A-Za-z0-9_.:-]{1,64}$/.test(x)).slice(0, 50);
  return {
    id: /^r[0-9a-f]{6,20}$/.test(String(r.id || "")) ? String(r.id) : newReminderId(),
    text, hm: String(h).padStart(2, "0") + ":" + String(mi).padStart(2, "0"), days, to, on: r.on !== false, nag: r.nag === true,
  };
}

export function cleanReminders(list) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(list) ? list : []) {
    const c = cleanReminder(r);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
    if (out.length >= REMINDER_MAX) break;
  }
  return out.sort((a, b) => (a.hm < b.hm ? -1 : a.hm > b.hm ? 1 : 0));
}

const isFor = (r, id) => !r.to.length || r.to.includes(id);

/** 這台盒子要顯示的提醒（只給畫面需要的欄位，不給其他台的編號） */
export function remindersFor(config, id) {
  return cleanReminders(config && config.reminders).filter((r) => r.on && isFor(r, id)).map((r) => ({ id: r.id, text: r.text, hm: r.hm, days: r.days }));
}

const DOW = ["", "一", "二", "三", "四", "五", "六", "日"];
export function daysText(days) {
  const d = cleanDays(days);
  if (d === "1234567") return "每天";
  if (d === "12345") return "週一到週五";
  if (d === "67") return "週六、週日";
  return "週" + d.split("").map((x) => DOW[x]).join("、");
}

/** 盒子回報 rem=<id>:<s|o>:<HHmm>（s 顯示了、o 按了知道了）→ 記在盒子紀錄。有變化回 true */
export function noteReminder(dev, raw, nowMs) {
  const m = /^(r[0-9a-f]{6,20}):([so]):(\d{2})(\d{2})$/.exec(String(raw || ""));
  if (!m) return false;
  const ymd = taipeiParts(nowMs).ymd;
  const hm = m[3] + ":" + m[4];
  const all = dev.rem && typeof dev.rem === "object" ? dev.rem : {};
  const cur = all[m[1]] && all[m[1]].d === ymd ? all[m[1]] : { d: ymd };
  if (cur[m[2]] === hm) return false;
  const next = {};
  // 只留最近兩天有動靜的，免得刪掉的提醒一直佔位置
  const keep = taipeiParts(nowMs - 2 * 86400000).ymd;
  for (const [k, v] of Object.entries(all)) if (v && v.d >= keep) next[k] = v;
  next[m[1]] = { ...cur, [m[2]]: hm };
  dev.rem = next;
  return true;
}

/** 某台今天這則提醒的狀態：off（今天不排）/ wait（還沒到）/ ok（按了）/ shown（顯示了、還沒按）/ miss（時間過了沒顯示，多半是電視沒開） */
export function reminderStatus(r, dev, nowMs) {
  const t = taipeiParts(nowMs);
  if (!r.on || !r.days.includes(String(t.dow))) return { state: "off", at: "" };
  const rec = dev && dev.rem && dev.rem[r.id];
  if (rec && rec.d === t.ymd) {
    if (rec.o) return { state: "ok", at: rec.o };
    if (rec.s) return { state: "shown", at: rec.s };
  }
  return { state: t.hm < r.hm ? "wait" : "miss", at: "" };
}

/* ────────────────────────── 作息 ────────────────────────── */

/** 心跳要寫回紀錄時順手記作息。dev.days = [[yyyymmdd, "HH:MM" 第一次開, 分鐘, 小時遮罩], …] 舊 → 新 */
export function noteDay(dev, nowMs, sinceWriteMs) {
  const day = taipeiParts(nowMs - DAY_START_MS).ymd;
  const t = taipeiParts(nowMs);
  const list = (Array.isArray(dev.days) ? dev.days : []).filter((d) => Array.isArray(d) && d.length >= 4);
  let cur = list.length ? list[list.length - 1] : null;
  if (!cur || cur[0] !== day) {
    if (cur && cur[0] > day) return;   // 時鐘倒退：不動
    cur = [day, t.hm, 0, 0];
    list.push(cur);
  } else if (sinceWriteMs > 0 && sinceWriteMs <= GAP_MS) {
    cur[2] = Math.min(1440, cur[2] + Math.round(sinceWriteMs / 60000));
  }
  cur[3] = (cur[3] | (1 << t.hour)) >>> 0;
  dev.days = list.slice(-DAYS_KEEP);
}

/** 今天的紀錄（凌晨 4 點後）；今天還沒開回 null */
export function todayOf(dev, nowMs) {
  const day = taipeiParts(nowMs - DAY_START_MS).ymd;
  const d = Array.isArray(dev && dev.days) ? dev.days[dev.days.length - 1] : null;
  return d && d[0] === day ? { first: d[1], minutes: d[2], mask: d[3] } : null;
}

const toMin = (hm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hm || ""));
  if (!m) return -1;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v < 240 ? v + 1440 : v;   // 凌晨 0～4 點排在一天的最後
};
export const minText = (v) => {
  const x = ((Math.round(v) % 1440) + 1440) % 1440;
  return String(Math.floor(x / 60)).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0");
};

/** 平常幾點開電視（最近 14 天、不含今天的中位數，分鐘）；天數不夠回 null */
export function usualOpen(dev, nowMs) {
  const today = taipeiParts(nowMs - DAY_START_MS).ymd;
  const oldest = taipeiParts(nowMs - DAY_START_MS - DAYS_KEEP * 86400000).ymd;
  const v = (Array.isArray(dev && dev.days) ? dev.days : [])
    .filter((d) => Array.isArray(d) && d[0] !== today && d[0] >= oldest).map((d) => toMin(d[1])).filter((x) => x >= 0).sort((a, b) => a - b);
  if (v.length < CARE_MIN_DAYS) return null;
  return (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2;
}

/** 報平安判斷：none（資料不夠）/ ok（今天開過了）/ wait（還沒到該擔心的時間）/ late（比平常晚兩小時以上還沒開） */
export function careState(dev, nowMs) {
  const usual = usualOpen(dev, nowMs);
  const t = todayOf(dev, nowMs);
  if (t) return { state: "ok", usual, first: t.first };
  if (usual == null) return { state: "none", usual: null, first: "" };
  let now = taipeiParts(nowMs).minutes;
  if (now < 240) now += 1440;
  return { state: now >= usual + CARE_LATE_MIN && now < 1320 ? "late" : "wait", usual, first: "" };
}

/** 作息圖要畫的 14 天（舊 → 新，缺的日子補空） */
export function dayGrid(dev, nowMs) {
  const by = {};
  for (const d of Array.isArray(dev && dev.days) ? dev.days : []) if (Array.isArray(d)) by[d[0]] = d;
  const out = [];
  for (let i = DAYS_KEEP - 1; i >= 0; i--) {
    const p = taipeiParts(nowMs - DAY_START_MS - i * 86400000);
    const d = by[p.ymd];
    out.push({ ymd: p.ymd, label: Number(p.ymd.slice(4, 6)) + "/" + Number(p.ymd.slice(6)), dow: DOW[p.dow], today: i === 0, first: d ? d[1] : "", minutes: d ? parseIntOr(d[2], 0) : 0, mask: d ? parseIntOr(d[3], 0) : 0 });
  }
  return out;
}
