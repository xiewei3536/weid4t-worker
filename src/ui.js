/**
 * 偉電視（WeiTV）管理中心 — 畫面產生器（3.0「彩條」）
 * ----------------------------------------------------------------
 * renderAdminHtml(ctx)      整頁
 * renderPartial(name, ctx)  單一區塊（前端局部刷新用）
 * ctx = { config, devices, codes, ota, sourceStatus, backupStatus, mon, audit, hist, homeProxy, catalog, origin, hasGithubToken, devicesError }
 *
 * 版面：七條色帶就是七個分頁（手風琴，左右分列；手機在底部），程式與樣式在 public/ui/。
 * 顏色：分頁與頻道分類各佔一色；狀態不用綠色——正常＝白、留意＝黃、壞了＝紅，沒事的時候畫面才安靜。
 * 頁面裡沒有行內程式（CSP 擋掉），互動一律用 data-act / data-confirm 由 app.js 接手；沒有 JS 時表單照樣能送。
 */

import {
  APP_CARE_VER,
  CMD_TYPES,
  FONT_SCALE_OPTIONS,
  HOME_FRESH_MS,
  SMOOTH_FRESH_MS,
  BUILD,
  actionText,
  configLabel,
  diffConfigKeys,
  escapeHtml as esc,
  effectiveFontScale,
  effectiveLines,
  formatTaipeiFull,
  formatTaipeiTime,
  homeProxyState,
  jsonForScript,
  maskToken,
  needsHomeProxy,
  onlineState,
  pendingCmd,
  relativeTime,
  sameHomeIp,
  smoothDetail,
  smoothness,
  verNum,
} from "./lib.js";
import { backupState, combineState, freshProbe, historySlots, isValidTgToken, lineReason, reasonText, selfHealText, sourceState, telegramReady, uptime24h } from "./monitor.js";
import { probeText } from "./probe.js";
import { careState, cleanReminders, dayGrid, daysText, minText, reminderStatus, todayOf, usualOpen } from "./care.js";
import { iconRef as icon, iconSprite, wMark } from "./brand.js";
import { ASSET_V } from "./asset_v.js";

const DAY = 86400000;

/** 七個分頁＝七條色帶（順序就是彩條的順序） */
export const TABS = [
  ["overview", "總覽"], ["devices", "電視"], ["source", "直播源"], ["auth", "授權"], ["notice", "通知"], ["alerts", "警示"], ["system", "系統"],
];

/* ────────────────────────── 小工具 ────────────────────────── */

/** 盒子播放健康：近 15 分鐘內回報重連 ≥3 次視為「不穩」 */
function playHealth(d, nowMs) {
  const pe = d && typeof d.pe === "number" ? d.pe : 0;
  const at = d && d.peAt ? Date.parse(d.peAt) || 0 : 0;
  const fresh = at && nowMs - at < 15 * 60000;
  if (!d || !("pe" in d)) return { level: "unknown", text: "未回報" };
  if (pe >= 3 && fresh) return { level: "bad", text: `不穩：近 10 分鐘重連 ${pe} 次${d.le ? "（" + d.le + "）" : ""}` };
  if (pe > 0 && fresh) return { level: "warn", text: `重連 ${pe} 次${d.le ? "（" + d.le + "）" : ""}` };
  return { level: "ok", text: "正常" };
}

function fontShort(v) {
  return { auto: "自動", normal: "標準", large: "大", xlarge: "特大" }[v] || v || "自動";
}

function devAuthed(d, nowMs) {
  return !!(d && d.authorized === true && (!d.expireAt || (Date.parse(d.expireAt) || 0) > nowMs));
}

/** 分鐘 → 人話 */
function fmtMin(min) {
  const m = Math.max(0, parseInt(min, 10) || 0);
  if (m < 60) return m + " 分鐘";
  if (m < 1440) return Math.floor(m / 60) + " 小時" + (m % 60 ? " " + (m % 60) + " 分" : "");
  return Math.floor(m / 1440) + " 天" + (Math.floor((m % 1440) / 60) ? " " + Math.floor((m % 1440) / 60) + " 小時" : "");
}

const devName = (d) => String((d && (d.nick || d.id)) || "（未命名）");
const hidden = (o) => Object.entries(o).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("");

/** 只有一顆按鈕的小表單 */
function act(action, fields, label, opt) {
  opt = opt || {};
  return `<form class="f1" method="POST" action="${action}"${opt.confirm ? ` data-confirm="${esc(opt.confirm)}"` : ""}>${hidden(fields)}<button class="b ${opt.kind || "b2"}"${opt.title ? ` title="${esc(opt.title)}"` : ""}>${opt.icon ? icon(opt.icon) : ""}<span>${label}</span></button></form>`;
}

/** 開關列：整列可按 */
function sw(id, label, hint, checked, extra) {
  return `<label class="sw"${extra || ""}><input type="checkbox" id="${id}" name="${id}"${checked ? " checked" : ""}><i></i><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ""}</span></label>`;
}

/** 區塊：標題＋一句說明＋內容 */
function card(title, body, opt) {
  opt = opt || {};
  const tag = opt.form ? "form" : "section";
  const attrs = opt.form ? ` method="POST" action="${opt.form}"${opt.confirm ? ` data-confirm="${esc(opt.confirm)}"` : ""}${opt.attrs || ""}` : opt.attrs || "";
  return `<${tag} class="card${opt.cls ? " " + opt.cls : ""}"${attrs}>
    <header><h3>${opt.icon ? icon(opt.icon) : ""}${title}</h3>${opt.right || ""}</header>
    ${opt.sub ? `<p class="sub">${opt.sub}</p>` : ""}${body}
  </${tag}>`;
}

const tag = (text, kind, title) => `<span class="tag${kind ? " " + kind : ""}"${title ? ` title="${esc(title)}"` : ""}>${esc(text)}</span>`;

/* ================================================================
 *  整頁
 * ================================================================ */

export function renderAdminHtml(ctx) {
  const { config, devices, mon } = ctx;
  const nowMs = Date.now();
  const list = Array.isArray(devices) ? devices : [];
  const unauth = config.requireActivation ? list.filter((d) => !d.blocked && !devAuthed(d, nowMs)).length : 0;
  const online = list.filter((d) => onlineState(d, nowMs) === "online").length;
  const alerts = mon && Array.isArray(mon.log) ? mon.log.filter((l) => l && nowMs - (Date.parse(l.at) || 0) < DAY).length : 0;
  const count = { devices: list.length ? online : "", auth: unauth || "", alerts: alerts || "" };

  const bars = TABS.map(([name, label], i) =>
    `<a class="bar" href="#${name}" data-tab="${name}" style="--i:${i};--c:var(--c${i})"><span class="bic">${icon(name)}</span><span class="blb">${label}</span><span class="bct" data-count="${name}">${esc(count[name] || "")}</span></a>`
  ).join("");
  const parts = {
    overview: ["overview"], devices: ["devices"], source: ["source", "home"], auth: ["auth", "codes"], notice: ["notice"], alerts: ["alerts"], system: ["system"],
  };
  const panels = TABS.map(([name, label], i) =>
    `<section class="panel" id="p-${name}" data-panel="${name}" style="--i:${i};--c:var(--c${i})" aria-label="${label}"><div class="scroll"><div class="wrap">${parts[name].map((p) => `<div data-part="${p}">${renderPartial(p, ctx)}</div>`).join("")}</div></div></section>`
  ).join("\n");
  const boot = { build: BUILD, version: config.version, channels: ctx.catalog ? ctx.catalog.list : [] };

  return `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#08080A">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/asset/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/ui/icon-180.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="偉電視">
<title>偉電視</title>
<link rel="preload" href="/ui/head.woff2?v=${ASSET_V}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/ui/num.woff2?v=${ASSET_V}" as="font" type="font/woff2" crossorigin>
<style>@font-face{font-family:WHead;src:url(/ui/head.woff2?v=${ASSET_V}) format("woff2");font-weight:900;font-display:swap}@font-face{font-family:WNum;src:url(/ui/num.woff2?v=${ASSET_V}) format("woff2");font-weight:800;font-display:swap}</style>
<link rel="stylesheet" href="/ui/app.css?v=${ASSET_V}">
<script src="/ui/wall.js?v=${ASSET_V}" defer></script>
<script src="/ui/app.js?v=${ASSET_V}" defer></script>
<noscript><link rel="stylesheet" href="/ui/nojs.css?v=${ASSET_V}"></noscript>
</head>
<body class="intro" data-tab="overview">
${iconSprite()}
<div id="tc" aria-hidden="true">${TABS.map((_, i) => `<i style="--i:${i};--c:var(--c${i})"></i>`).join("")}</div>
<canvas id="gl" aria-hidden="true"></canvas>
<div id="veil" aria-hidden="true"></div>
<nav id="bars" aria-label="管理分頁">${bars}</nav>
<main id="stage">
${panels}
</main>
<div id="util"><span id="clock"></span><button type="button" class="ub" data-act="refresh" aria-label="重新整理資料" title="重新整理資料">${icon("refresh")}</button></div>
<div id="host"></div>
<div id="toast" role="status" aria-live="polite"></div>
<script type="application/json" id="boot">${jsonForScript(boot)}</script>
</body>
</html>`;
}

/** 前端局部刷新：回傳單一區塊的 HTML；未知名稱回 null */
export function renderPartial(name, ctx) {
  switch (name) {
    case "overview": return renderOverview(ctx);
    case "devices": return renderDevicesSection(ctx);
    case "codes": return renderCodesSection(ctx);
    case "source": return renderSourcePanel(ctx);
    case "home": return renderHomeProxyCard(ctx);
    case "auth": return renderAuthSettings(ctx);
    case "notice": return renderNoticePanel(ctx);
    case "alerts": return renderAlertsPanel(ctx);
    case "system": return renderSystemPanel(ctx);
    default: return null;
  }
}

/* ================================================================
 *  一眼狀態（總覽、直播源共用）
 * ================================================================ */

/** 綜合直播源（主 / 備援線路、家用備援）、盒子、設定，算出 level 與要講的話 */
function situation(ctx, nowMs) {
  const { config, mon } = ctx;
  const devs = Array.isArray(ctx.devices) ? ctx.devices : [];
  const ss = ctx.sourceStatus;
  // 看門狗自報 + 監控每 5 分鐘的雲端實測（真的播一台）合起來判斷
  const wd = sourceState(ss, nowMs);
  const state = combineState(wd, mon && mon.src, nowMs);
  const bss = ctx.backupStatus;
  const bstate = backupState(config, bss, nowMs, mon && mon.bsrc);
  const hp = ctx.homeProxy;
  const hpState = homeProxyState(hp, nowMs);
  // 家用備援真的派得上用場：在線、自報健康、而且會下發（手動備援沒蓋過它）
  const homeUsable = !!hp && hp.healthy !== false && hpState === "online" && needsHomeProxy(config);
  const on = devs.filter((d) => onlineState(d, nowMs) === "online");
  const homeBoxes = hp && hp.publicIp ? on.filter((d) => sameHomeIp(d.ip, hp.publicIp)).length : 0;
  const onBackup = on.filter((d) => d.ln === 1).length;
  const down = (s) => s === "bad" || s === "stale";
  const latest = ctx.ota && ctx.ota.version ? ctx.ota.version : 0;
  const unauth = config.requireActivation ? devs.filter((d) => !d.blocked && !devAuthed(d, nowMs)) : [];
  const issues = [];
  const add = (level, text, go) => issues.push({ level, text, go: go || "" });
  if (down(state)) {
    const why = state === "bad"
      ? wd === "bad" ? reasonText(ss.reason) : lineReason({ reason: "probe", probe: freshProbe(mon && mon.src, nowMs) })
      : ss && ss._unreachable ? `連不上主機，${ss._unreachable}` : "看門狗沒回報，VPS 可能離線";
    const away = on.length - homeBoxes;
    if (down(bstate)) add("red", `主線路與備援線路都異常（主線路：${why}），電視可能沒有畫面`, "source");
    else if (bstate === "ok") add("yellow", `主線路異常（${why}）→ 電視已自動改用備援線路`, "source");
    else if (homeUsable && away <= 0) add("yellow", `主線路異常（${why}）→ 同一個家的電視有家用備援撐著`, "source");
    else if (homeUsable) add("red", `主線路異常（${why}）；家用備援只顧得到同一個家的 ${homeBoxes} 台，其他 ${away} 台受影響`, "source");
    else if (state === "bad") add("red", `直播源異常：${why}，看門狗處理中${bstate === "none" ? "（備援線路沒有監測資料，電視會自動嘗試改用）" : ""}`, "source");
    else add("red", (ss && ss._unreachable ? `連不上直播源主機（${ss._unreachable}），VPS 可能離線` : "直播源伺服器的看門狗沒回報，VPS 可能離線") + (bstate === "none" ? "（電視會自動嘗試備援線路）" : ""), "source");
  } else if (down(bstate)) {
    add("yellow", `備援線路異常（${bstate === "bad" ? lineReason(mon && mon.bsrc, bss) : bss && bss._unreachable ? "連不上主機" : "看門狗沒回報"}），主線路正常、不影響觀看`, "source");
  }
  // 雲端實測播得出來、但看門狗讀不到 / 沒回報：現在能看，可是出事時沒人自動修
  if (wd === "stale" && state === "ok") add("yellow", `直播源看門狗${ss && ss._unreachable ? "狀態讀不到（" + ss._unreachable + "）" : "沒回報"}（雲端實測仍播得出來）：出事時不會自動修復，請查 VPS 的排程`, "source");
  if (onBackup && !down(state)) add("yellow", `${onBackup} 台電視還在走備援線路`, "devices");
  const failing = on.filter((d) => d.lastOk === false && nowMs - (Date.parse(d.lastResultAt) || 0) < 3600000).length;
  if (failing) add("red", `${failing} 台電視最近載入頻道失敗`, "devices");
  const unstable = on.filter((d) => playHealth(d, nowMs).level === "bad").length;
  if (unstable) add("yellow", `${unstable} 台電視播放不穩（一直重連）`, "devices");
  // 盒子自己回報的卡頓（App 1.0.0.29+）：一台多半是那個家的網路；兩台以上同時卡多半是直播源或線路
  const stalling = on.filter((d) => smoothness(d, nowMs).level === "bad").length;
  if (stalling >= 2) add("red", `${stalling} 台電視同時播放卡頓，多半是直播源主機或線路`, "source");
  else if (stalling) add("yellow", "1 台電視播放卡頓（近 10 分鐘常卡）", "devices");
  const relay = ss && !ss._unreachable && ss.relay && typeof ss.relay === "object" ? ss.relay : null;
  if (relay && relay.delivery !== "proxy" && relay.direct_ok === false && !down(state)) add("yellow", "切片直連 CDN 失效，暫時改由主機代抓（比較慢）", "source");
  if (!config.subscriptionUrl) add("red", "尚未設定訂閱網址，電視沒有頻道", "source");
  if (unauth.length) add("yellow", `${unauth.length} 台電視等你開通`, "auth");
  if (config.forceRefresh) add("yellow", "強制刷新旗標開著，電視每次都會重載清單", "system");
  const watchedOff = devs.filter((d) => d.watch === true && onlineState(d, nowMs) === "offline").length;
  if (watchedOff) add("yellow", `${watchedOff} 台重點監控的電視離線`, "devices");
  for (const d of devs) if (d.care === true && !d.blocked && careState(d, nowMs).state === "late") add("yellow", `${devName(d)} 今天還沒開電視（平常約 ${minText(usualOpen(d, nowMs))}）`, "devices/" + d.id);
  const lastProbe = freshProbe(mon && mon.src, nowMs);
  if (lastProbe && lastProbe.segmentOffset > 0) add("yellow", "最新切片失效，雲端僅能讀取較舊的切片", "source");
  if (ctx.devicesError) add("yellow", "電視清單讀取失敗（資料庫暫時不能用，或今天的免費額度用完了），過一會兒再看", "");
  issues.sort((a, b) => (a.level === "red" ? 0 : 1) - (b.level === "red" ? 0 : 1));   // 要緊的排前面
  const level = issues.length ? issues[0].level : "green";
  return { level, issues, ss, bss, state, bstate, wd, hp, hpState, homeBoxes, homeUsable, onBackup, on, devs, latest, relay, down };
}

/** 主線路斷在哪一段：a = 4gtv → 主機、b = 主機 → 電視、"" = 沒斷 */
function breakAt(s) {
  if (!s.down(s.state)) return "";
  if (s.state === "stale") return "b";
  const r = s.wd === "bad" ? s.ss.reason : "probe";
  return r === "nginx" || r === "probe" ? "b" : "a";
}

/** 訊號路徑：4gtv ══ 直播主機 ══ 電視。哪一段斷了，色帶就在那一段斷開 */
function signalPath(s, big) {
  const cut = breakAt(s);
  const known = s.state !== "none";
  const node = (cls, name, sub) => `<div class="nd ${cls}"><b>${esc(name)}</b><small>${esc(sub)}</small></div>`;
  const link = (id) => `<div class="lk${cut === id ? " cut" : ""}${known ? "" : " dim"}" aria-hidden="true"><i></i></div>`;
  const upHost = s.ss && !s.ss._unreachable;
  const saved = cut && s.onBackup ? `<p class="saved">${s.onBackup} 台走備援線路，畫面沒有斷</p>` : "";
  return `<div class="path${big ? " big" : ""}" role="img" aria-label="${cut ? "訊號在" + (cut === "a" ? "官方到主機" : "主機到電視") + "這段斷了" : "訊號暢通"}">
    ${node("", "4gtv", "官方訊號")}${link("a")}${node(cut === "b" ? "bad" : "", "直播主機", upHost && s.ss.proxy_version ? "代理 " + s.ss.proxy_version : cut === "b" ? "連不上" : "轉送中")}${link("b")}${node("tvn", s.on.length + " 台電視", s.on.length ? "開著" : "現在都關著")}
  </div>${saved}`;
}

/* ================================================================
 *  總覽
 * ================================================================ */

/** 一台電視：螢幕（畫面由前端依台名補上）＋名字＋正在播什麼 */
function tvTile(d, ctx, nowMs) {
  const st = onlineState(d, nowMs);
  const { config } = ctx;
  const authed = !config.requireActivation || devAuthed(d, nowMs);
  const s = d.blocked ? "blocked" : !authed ? "new" : st === "online" ? "on" : st;
  const sm = smoothness(d, nowMs);
  const ph = playHealth(d, nowMs);
  const tags = [];
  if (s === "on") {
    if (sm.level === "bad" || sm.level === "warn") tags.push(tag(sm.short, sm.level === "bad" ? "bad" : "warn", [sm.text].concat(smoothDetail(d)).join(" · ")));
    if (ph.level === "bad") tags.push(tag(`重連 ${d.pe} 次`, "bad", ph.text));
    if (d.ln === 1) tags.push(tag("備援線路", "warn", "主線路連續失敗，電視自動改用備援線路"));
  }
  const what = s === "on" ? (d.now ? "正在看" : "開著") : s === "blocked" ? "已封鎖" : s === "new" ? "等你開通" : "沒開・" + (relativeTime(d.lastSeen, nowMs) || "還沒開過");
  return `<a class="tv" href="#devices/${esc(encodeURIComponent(d.id))}" data-s="${s}" data-lv="${s === "on" ? sm.level : ""}" data-ch="${esc(s === "on" ? d.now || "" : "")}">
      <span class="scr"><span class="pic"></span><span class="cap"><b class="no"></b><span class="cn">${esc(s === "on" ? d.now || "" : "")}</span></span></span>
      <span class="who">${esc(devName(d))}</span><span class="what">${esc(what)}</span>${tags.length ? `<span class="tgs">${tags.join("")}</span>` : ""}
    </a>`;
}

const ORDER = { online: 0, today: 1, offline: 2 };
function sortDevices(list, nowMs) {
  return list.slice().sort((a, b) => (a.blocked ? 1 : 0) - (b.blocked ? 1 : 0) || ORDER[onlineState(a, nowMs)] - ORDER[onlineState(b, nowMs)] || devName(a).localeCompare(devName(b), "zh-Hant"));
}

export function renderOverview(ctx) {
  const { config, mon, ota } = ctx;
  const nowMs = Date.now();
  const s = situation(ctx, nowMs);
  const title = s.level === "green" ? "一切正常" : s.level === "yellow" ? "需要留意" : "有問題要處理";
  const watching = s.on.filter((d) => d.now && !d.blocked);
  const names = [...new Set(watching.map((d) => d.now))];
  const lead = !s.devs.length
    ? "還沒有電視。到「電視」分頁看怎麼加第一台。"
    : s.on.length
    ? `${s.on.length} 台電視開著${names.length ? `，正在看 ${names.slice(0, 3).join("、")}${names.length > 3 ? " 等 " + names.length + " 台" : ""}` : ""}`
    : `${s.devs.length} 台電視現在都關著`;

  const notes = [];
  if (s.latest) {
    const old = s.devs.filter((d) => verNum(d.v) && verNum(d.v) < s.latest).length;
    if (old) notes.push(`${icon("box")}<span>${old} 台還沒更新到 App <b>${esc(ota.name)}</b>，下次開機會跳出更新提示${config.otaEnabled === false ? "（目前停用中）" : ""}</span>`);
  }
  if (config.marquee && config.marqueeUntil && (Date.parse(config.marqueeUntil) || 0) > nowMs) notes.push(`${icon("notice")}<span>跑馬燈播放中「${esc(config.marquee)}」，到 ${esc(formatTaipeiTime(config.marqueeUntil))}</span>`);
  if (config.notice && (!config.noticeUntil || (Date.parse(config.noticeUntil) || 0) > nowMs)) notes.push(`${icon("notice")}<span>公告顯示中「${esc(config.notice)}」${config.noticeUntil ? "，到 " + esc(formatTaipeiFull(config.noticeUntil)) : ""}</span>`);

  const events = (mon && Array.isArray(mon.log) ? mon.log : []).slice(0, 5);
  return `
    <header class="say" data-level="${s.level}">
      <p class="mark">${wMark()}<span>偉電視</span></p>
      <h1>${title}</h1>
      <p class="lead">${esc(lead)}</p>
      ${s.issues.length ? `<ul class="issues">${s.issues.map((i) => `<li class="${i.level}">${i.go ? `<a href="#${esc(i.go)}">${esc(i.text)}${icon("next")}</a>` : `<span>${esc(i.text)}</span>`}</li>`).join("")}</ul>` : ""}
    </header>
    <div class="tvs" data-n="${Math.min(9, s.devs.length)}">${sortDevices(s.devs, nowMs).map((d) => tvTile(d, ctx, nowMs)).join("")}</div>
    <div class="below">
      ${signalPath(s)}
      ${renderQualityBlock(ctx, nowMs)}
      ${card("這 24 小時的訊號", renderHistoryStrip(mon, nowMs), { cls: "flat" })}
      ${events.length ? card("最近發生的事", renderAlertRows(events, nowMs, 5), { cls: "flat", right: `<a class="more" href="#alerts">全部${icon("next")}</a>` }) : ""}
      ${notes.length ? `<ul class="notes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul>` : ""}
    </div>`;
}

/** 24 小時健康色條（96 格 × 15 分鐘） */
export function renderHistoryStrip(mon, nowMs) {
  if (!mon || !Array.isArray(mon.hist) || !mon.hist.length) {
    return `<p class="none">監控每 5 分鐘檢查一次，跑過之後這裡會畫出 24 小時的訊號紀錄。</p>`;
  }
  const word = { ok: "正常", bad: "異常", stale: "主機沒回報", none: "無資料" };
  const slots = historySlots(mon, nowMs, 96);
  const up = uptime24h(mon, nowMs);
  const seen = new Set(slots.map((x) => x.state));
  const legend = ["ok", "bad", "stale", "none"].filter((k) => seen.has(k)).map((k) => `<span><i class="${k}"></i>${word[k]}</span>`).join("");
  return `<div class="hist">${slots.map((x, i) => `<i class="${x.state}" style="--n:${i}" title="${esc(formatTaipeiTime(new Date(x.t).toISOString()))} ${word[x.state]}"></i>`).join("")}</div>
    <div class="hax"><span>${esc(formatTaipeiTime(new Date(nowMs - DAY).toISOString()))}</span><span class="lg">${legend}${up != null ? `<b>可用率 ${up}%</b>` : ""}</span><span>現在</span></div>`;
}

const ALERT_KIND = {
  src_down: "直播源異常", src_stale: "看門狗沒回報", src_up: "直播源恢復",
  src_down_bk: "主線路異常（有備援）", both_down: "主備線路都異常", bsrc_down: "備援線路異常", bsrc_up: "備援線路恢復",
  dev_off: "電視離線", dev_on: "電視回來了", dev_fail: "電視載入失敗", dev_stall: "電視播放卡頓",
  care_late: "今天還沒開電視", care_ok: "開電視了", rem_miss: "提醒沒按",
};
const KIND_LEVEL = { src_up: "ok", bsrc_up: "ok", dev_on: "ok", care_ok: "ok", both_down: "bad", src_down: "bad" };
function renderAlertRows(log, nowMs, limit) {
  const rows = (Array.isArray(log) ? log : []).slice(0, limit || 8);
  if (!rows.length) return `<p class="none">還沒有任何事件，這是好事。</p>`;
  return `<ol class="log">${rows.map((l) => {
    const st = String(l.status || "");
    const stTxt = st === "sent" ? "已發 Telegram" : st === "muted" ? "靜音時段未發" : st === "no-telegram" ? "未設定 Telegram" : st.startsWith("failed") ? "發送失敗：" + st.slice(8) : st;
    const lines = String(l.text || "").split("\n");
    // 是哪一台：新紀錄有 who；舊紀錄從第一行「圖示 標題 名字（編號）」拆出來
    const who = l.who || (/^dev_/.test(l.kind) ? ((/^\S+ \S+ (.+)$/.exec(lines[0]) || [])[1] || "").replace(/（[^（）]*）$/, "") : "");
    return `<li class="${KIND_LEVEL[l.kind] || "warn"}"><time title="${esc(formatTaipeiFull(l.at))}">${esc(relativeTime(l.at, nowMs))}</time><div><b>${esc(ALERT_KIND[l.kind] || l.kind)}${who ? `：${esc(who)}` : ""}</b><p>${esc(lines.slice(lines.length > 1 ? 1 : 0).join("\n"))}</p><small>${esc(stTxt)}</small></div></li>`;
  }).join("")}</ol>`;
}

/**
 * 播放品質：看得順不順，一眼看完。
 *   - 盒子自己回報的卡頓、換台速度（App 1.0.0.29+ 心跳）
 *   - 直播源主機最近 24 小時的播放紀錄、切片走哪條路（代理 2.4+，看門狗 status.json 的 quality / relay）
 * 兩邊都沒有資料（舊版 App + 舊版代理，或第三方源）就不顯示。
 */
export function renderQualityBlock(ctx, nowMs) {
  const devs = Array.isArray(ctx.devices) ? ctx.devices : [];
  const ss = ctx.sourceStatus && !ctx.sourceStatus._unreachable ? ctx.sourceStatus : null;
  const q = ss && ss.quality && typeof ss.quality === "object" ? ss.quality : null;
  const relay = ss && ss.relay && typeof ss.relay === "object" ? ss.relay : null;
  const online = devs.filter((d) => onlineState(d, nowMs) === "online");
  const reporting = online.filter((d) => {
    const age = nowMs - Date.parse(d.rbAt);
    return Number.isFinite(d.rb) && age >= 0 && age < SMOOTH_FRESH_MS;
  });
  if (!q && !relay && !reporting.length) return "";

  const secs = (ms) => Math.round(ms / 100) / 10;
  const tile = (num, unit, label, tone, sub) =>
    `<div class="q ${tone}"><small>${esc(label)}</small><b>${esc(num)}${unit ? `<i>${esc(unit)}</i>` : ""}</b><p>${esc(sub || "")}</p></div>`;
  const tiles = [];

  if (reporting.length) {
    const bad = reporting.filter((d) => smoothness(d, nowMs).level === "bad").length;
    const warn = reporting.filter((d) => smoothness(d, nowMs).level === "warn").length;
    tiles.push(tile(bad ? `${bad} 台常卡` : warn ? `${warn} 台偶爾卡` : "都很順", "", "現在", bad ? "bad" : warn ? "warn" : "ok",
      `${reporting.length} 台電視回報` + (online.length > reporting.length ? `，另 ${online.length - reporting.length} 台還沒回報` : "")));
  } else {
    tiles.push(tile("—", "", "現在", "mute", online.length ? "開著的電視還沒有近期回報" : "目前沒有電視開著"));
  }
  if (q && q.minutes_watched > 0) {
    const bad = q.bad_minutes || 0;
    const pct = Math.round((1 - bad / q.minutes_watched) * 1000) / 10;
    tiles.push(tile(pct, "%", "24 小時順暢", pct >= 99 ? "ok" : pct >= 95 ? "warn" : "bad", `看了 ${fmtMin(q.minutes_watched)}，${bad ? bad + " 分鐘有狀況" : "全程正常"}`));
  } else if (q) {
    tiles.push(tile("—", "", "24 小時順暢", "mute", "這 24 小時沒有人收看"));
  }
  const zts = reporting.map((d) => d.zt).filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
  const pm = ss && ss.probe_ms && typeof ss.probe_ms === "object" ? ss.probe_ms : null;
  if (zts.length) {
    const mid = (zts[Math.floor((zts.length - 1) / 2)] + zts[Math.floor(zts.length / 2)]) / 2;
    tiles.push(tile(secs(mid), "秒", "換台速度", mid <= 2500 ? "ok" : mid <= 5000 ? "warn" : "bad", "按下去到出畫面"));
  } else if (pm && pm.segment > 0) {
    const total = (pm.m3u8 || 0) + pm.segment;
    tiles.push(tile(secs(total), "秒", "開播實測", total <= 2500 ? "ok" : total <= 5000 ? "warn" : "bad", "主機自己播一台要多久"));
  }
  if (relay) {
    if (relay.delivery === "proxy") tiles.push(tile("主機代抓", "", "影片線路", "mute", "設定為一律經主機轉送"));
    else if (relay.direct_ok === false) tiles.push(tile("主機代抓", "", "影片線路", "warn", "直連 CDN 失效，暫時經主機轉送（較慢）"));
    else tiles.push(tile("直連 CDN", "", "影片線路", "ok", relay.fallback_clients ? `${relay.fallback_clients} 個位址暫時代抓` : "電視直接下載，不繞主機"));
  }

  const paused = ss && Array.isArray(ss.channels_paused) ? ss.channels_paused.filter((c) => c && c.name) : [];
  const pausedNote = paused.length
    ? `<details class="paused"><summary>${paused.length} 台暫停播出：${esc(paused.slice(0, 2).map((c) => c.name).join("、"))}${paused.length > 2 ? " 等" : ""}</summary><ul>${paused.map((c) => `<li><b>${esc(c.number || "—")}</b>${esc(c.name)}<small>${String(c.reason || "").includes("會員") ? "需會員授權" : "來源暫不可用"}</small></li>`).join("")}</ul></details>`
    : "";
  const loss = q ? [["清單請求失敗", q.m3u8_errors], ["漏片事件", q.gaps], ["更新失敗", q.refresh_errors], ["切片失敗", q.ts_errors]].filter(([, n]) => Number.isFinite(n) && n > 0) : [];
  return `<section class="qs"><div class="qg">${tiles.join("")}</div>${loss.length ? `<p class="loss">近 24 小時 ${loss.map(([l, n]) => `<span>${l} <b>${n}</b> 次</span>`).join("")}</p>` : ""}${pausedNote}</section>`;
}

/* ================================================================
 *  直播源
 * ================================================================ */

/** 雲端實測的一行：每 5 分鐘從 Cloudflare 照盒子的走法真的播一台 */
function probeLineHtml(p, nowMs) {
  if (!p || p.lan) return "";
  return `<p class="${p.ok ? "" : "bad"}">雲端實測（${esc(relativeTime(new Date(p.at).toISOString(), nowMs) || "剛剛")}）：${esc(probeText(p))}</p>`;
}

/** 一條線路的狀態（主線路 / 備援線路共用）；line = 監控狀態（帶雲端實測） */
function lane(ss, label, nowMs, isBackup, line) {
  const p = freshProbe(line, nowMs);
  const probe = probeLineHtml(p, nowMs);
  const row = (tone, word, body) => `<div class="lane ${tone}"><h4>${label} <b>${word}</b></h4><div>${body}${probe}</div></div>`;
  if (!ss) {
    // 沒有看門狗（第三方源，或 status.json 讀不到）：只靠雲端實測
    if (!p || p.lan) return "";
    const bad = !p.ok && (line.probeFails || 0) >= 2;
    return row(p.ok ? "ok" : bad && !isBackup ? "bad" : "warn", p.ok ? "播得出來" : bad ? "播不出來" : "實測失敗一次", "<p>這條沒有看門狗資料，靠雲端實測。</p>");
  }
  if (ss._unreachable) {
    if (p && p.ok) return row("warn", "看門狗讀不到", `<p>${esc(ss._unreachable)}，但雲端實測還播得出來：出事時不會自動修復，請查 VPS。</p>`);
    return row(isBackup ? "warn" : "bad", "連不上", `<p>${esc(ss._unreachable)}，VPS 可能離線、關機或網路斷了。${isBackup ? "主線路正常時不影響觀看。" : ""}</p>`);
  }
  const ageMs = ss.checked_at_ms ? nowMs - ss.checked_at_ms : NaN;
  const stale = !Number.isFinite(ageMs) || ageMs > 20 * 60 * 1000;
  const when = ss.checked_at_ms ? relativeTime(new Date(ss.checked_at_ms).toISOString(), nowMs) : "-";
  const facts = [
    ss.public_ip ? `出口 IP ${esc(ss.public_ip)}` : "",
    ss.epg_updated ? `節目表 ${esc(String(ss.epg_updated).slice(5, 16))} 更新` : "",
    ss.proxy_version ? `代理 ${esc(ss.proxy_version)}` : "",
    ss.relay && Array.isArray(ss.relay.watching) && ss.relay.watching.length ? `正在播 ${esc(ss.relay.watching.slice(0, 3).join("、"))}` : "",
    ss.last_action && ss.last_action !== "none" ? `最近自動處置：${esc(actionText(ss.last_action))}${ss.last_action_at ? "（" + esc(relativeTime(ss.last_action_at, nowMs)) + "）" : ""}` : "",
    esc(selfHealText(ss)),
  ].filter(Boolean);
  const tail = facts.length ? `<ul class="lf">${facts.map((f) => `<li>${f}</li>`).join("")}</ul>` : "";
  if (stale) return row("warn", when === "-" ? "沒有回報" : `${when}後就沒再回報`, "<p>看門狗停了，VPS 可能離線或排程停了。</p>");
  if (ss.healthy && p && !p.ok && (line.probeFails || 0) >= 2) {
    return row(isBackup ? "warn" : "bad", "播不出來", "<p>看門狗自報正常，但從雲端照電視的走法實測連續失敗：多半是對外入口（nginx、埠、防火牆）或主機網路，看門狗看不出來也不會自動處理，請登入 VPS 執行 4gtv doctor。</p>");
  }
  if (ss.healthy) return row("ok", "正常", `<p>看門狗 ${when}實測通過</p>${tail}`);
  return row(isBackup ? "warn" : "bad", "異常", `<p>連續 ${esc(ss.consecutive_failures)} 次實測失敗：${esc(reasonText(ss.reason))}（${when}）。看門狗會自動清快取、重啟與更換出口節點。${isBackup ? "主線路正常時不影響觀看，有空再處理。" : "若 30 分鐘內未恢復請登入 VPS 查看。"}</p>${tail}`);
}

export function renderSourcePanel(ctx) {
  const { config, mon } = ctx;
  const nowMs = Date.now();
  const s = situation(ctx, nowMs);
  const hasBackup = !!String(config.backupSubscriptionUrl || "").trim();
  const lanes = [lane(ctx.sourceStatus, hasBackup ? "主線路" : "直播源", nowMs, false, mon && mon.src)];
  if (hasBackup) {
    const bp = freshProbe(mon && mon.bsrc, nowMs);
    lanes.push(lane(ctx.backupStatus, "備援線路", nowMs, true, mon && mon.bsrc) ||
      `<div class="lane"><h4>備援線路 <b>已設定</b></h4><div><p>${bp && bp.lan ? "是區網網址，雲端無法實測。" : "雲端實測還沒跑。"}主線路連續失敗時電視會自動改用它。</p></div></div>`);
  }
  return `
    <header class="ph"><h2>直播源</h2></header>
    ${signalPath(s, true)}
    <div class="lanes">${lanes.filter(Boolean).join("") || `<p class="none">${config.subscriptionUrl ? "監控每 5 分鐘檢查一次，跑過之後這裡會顯示線路狀況。" : "先在下面貼上訂閱網址。"}</p>`}</div>
    ${card("訂閱網址", `
      ${hidden({ _fields: "source" })}
      <label class="fl"><span>主線路</span><textarea id="subscriptionUrl" name="subscriptionUrl" rows="2" spellcheck="false" placeholder="http://主機:5050/channel?type=m3u&amp;token=…">${esc(config.subscriptionUrl)}</textarea></label>
      <label class="fl"><span>備援訂閱網址（選填）<small>主線路連續失敗時電視自動改用，同名頻道合併多線路。不用請留空；留空時，跟家用備援同一個家的電視會自動拿家用代理當備援。</small></span><textarea id="backupSubscriptionUrl" name="backupSubscriptionUrl" rows="2" spellcheck="false" placeholder="另一台主機的網址（不用請留空）">${esc(config.backupSubscriptionUrl || "")}</textarea></label>
      <div class="row">
        <button type="submit" class="b b1">${icon("check")}<span>儲存直播源</span></button>
        <button type="button" class="b b2" data-act="test" data-which="main">${icon("play")}<span>測試主線路</span></button>
        <button type="button" class="b b2" data-act="test" data-which="backup">${icon("play")}<span>測試備援</span></button>
      </div>
      <div id="testResult" class="result" hidden></div>
      <div id="testResultBackup" class="result" hidden></div>`, { form: "/admin/save", sub: `App 不內建任何網址，一律由這裡下發。換網址只要改這裡，開著的電視約 90 秒內自己換過去（App 1.0.0.30 以前的最慢 ${esc(config.pollIntervalMinutes)} 分鐘，想立刻換就按下面的「全部重新載入」）。` })}
    ${card("全部電視重新載入", act("/admin/device", { action: "cmd_all", value: "reload" }, "全部重新載入頻道", { icon: "refresh", confirm: "讓所有電視重新載入頻道？播放會中斷約 2 秒。" }), { sub: "換完直播源不想等，就讓所有電視現在重抓一次清單，約 90 秒內生效。" })}`;
}

/**
 * 家用備援卡片（直播源分頁）：家裡電腦的代理自動登記的狀態、角色、進階金鑰。
 * 金鑰只出現在這張卡的密碼欄（管理員專用頁面），複製時提示訊息不回顯金鑰內容。
 */
export function renderHomeProxyCard(ctx) {
  const { config, origin } = ctx;
  const hp = ctx.homeProxy;
  const nowMs = Date.now();
  const st = homeProxyState(hp, nowMs);
  const role = config.homeProxyRole === "primary" ? "primary" : "backup";
  const manual = !!String(config.backupSubscriptionUrl || "").trim();
  const key = String(config.homeProxyKey || "");
  const badge = st === "online" ? (hp.healthy === false ? tag("在線・自報異常", "warn") : tag("在線", "on")) : st === "offline" ? tag("離線", "bad") : tag("尚未登記");
  const notes = [];
  const pr = hp && hp.probe && typeof hp.probe === "object" ? hp.probe : null;
  if (hp && hp.healthy === false) notes.push(["warn", `家用代理自己實測播不出來${pr && pr.error ? "（" + pr.error + "）" : "（或抓不到頻道）"} → 暫時不給電視用，恢復後自動繼續。`]);
  if (hp && !pr && st === "online") notes.push(["", "這台家用代理版本較舊，沒有回報播放實測；在家裡電腦重跑一次安裝指令就會升級。"]);
  if (hp && nowMs - (Date.parse(hp.lastSeen) || 0) > HOME_FRESH_MS) notes.push(["warn", "超過 2 小時沒有登記 → 暫時不給電視用（電腦關機、睡眠或代理沒在跑）。"]);
  if (manual && role === "backup") notes.push(["", "上面已手動填「備援訂閱網址」→ 電視用手動那條，家用代理只顯示狀態。想讓家裡的電視用家用代理，就清空手動備援，或把角色改成「優先」。"]);
  const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const info = hp
    ? `<dl class="kv">
        ${row("區網網址", esc(hp.lanUrl))}${row("家裡的公網 IP", esc(hp.publicIp || "-"))}${row("版本／頻道", `${esc(hp.version || "-")}・${esc(hp.channels != null ? hp.channels : "-")} 台`)}
        ${row("最後回報", `${esc(relativeTime(hp.lastSeen, nowMs) || "-")}（${esc(formatTaipeiFull(hp.lastSeen))}）`)}
        ${row("登記方式", hp.via === "box" ? `免金鑰${hp.boxId ? `，由同一個家的電視 ${esc(hp.boxId)} 擔保` : ""}` : "金鑰")}
        ${row("播放實測（代理每 5 分鐘自己播一台）", pr ? esc(probeText(pr)) : "舊版代理沒有回報")}
      </dl>`
    : `<p class="none">還沒有家用代理登記過。在家裡的 Windows 電腦執行安裝指令，裝好幾分鐘內就會出現在這裡。</p>`;

  return card("家用備援（家裡電腦）", `
      ${info}${notes.map((n) => `<p class="nb ${n[0]}">${esc(n[1])}</p>`).join("")}
      <form method="POST" action="/admin/save">${hidden({ _fields: "home" })}
        <div class="pick">
          <label><input type="radio" name="homeProxyRole" value="backup"${role === "backup" ? " checked" : ""}><span><b>備援</b><small>雲端主線路壞了才改用家用代理（預設）</small></span></label>
          <label><input type="radio" name="homeProxyRole" value="primary"${role === "primary" ? " checked" : ""}><span><b>優先</b><small>家裡的電視優先走家用代理，雲端主線路改當備援</small></span></label>
        </div>
        <button type="submit" class="b b2"><span>儲存角色</span></button>
      </form>
      <details class="more"><summary>進階：登記金鑰（選用）</summary>
        <p class="sub">平常不用金鑰：同一個家 24 小時內有已開通的電視上線，家用代理就能自動登記。電視還沒開通、或要讓另一個地方的電腦強制接手時，才在安裝時帶這把金鑰（標頭 <code>X-Home-Key</code>）。登記端點 <code>POST ${esc(origin)}/api/home-proxy</code></p>
        ${key
          ? `<input type="password" id="homeKey" value="${esc(key)}" readonly autocomplete="off" spellcheck="false">
        <div class="row"><button type="button" class="b b2" data-act="key-show">${icon("eye")}<span>顯示</span></button><button type="button" class="b b2" data-act="key-copy">${icon("copy")}<span>複製金鑰</span></button>
        ${act("/admin/system", { action: "regen_home_key" }, "重新產生", { kind: "b3", icon: "refresh", confirm: "重新產生後舊金鑰立即失效：帶舊金鑰登記的家用代理要改用新金鑰（免金鑰登記的不受影響）。確定？" })}</div>`
          : act("/admin/system", { action: "regen_home_key" }, "產生金鑰", { icon: "key" })}
      </details>`, { right: badge, sub: "家裡電腦跑的代理會自動登記，只給跟它同一個家的電視用，走區網直連。換新電腦執行安裝指令就會自動登記，不用改這裡。" });
}

/* ================================================================
 *  授權 + 啟動碼
 * ================================================================ */

export function renderAuthSettings(ctx) {
  const { config } = ctx;
  const nowMs = Date.now();
  const devs = Array.isArray(ctx.devices) ? ctx.devices : [];
  const wait = config.requireActivation ? devs.filter((d) => !d.blocked && !devAuthed(d, nowMs)) : [];
  const waiting = wait.length
    ? card(`${wait.length} 台等你開通`, `<ul class="wait">${wait.map((d) => `<li><div><b>${esc(devName(d))}</b><small>${esc([d.m, "最後上線 " + (relativeTime(d.lastSeen, nowMs) || "-"), d.expireAt ? "授權已到期" : ""].filter(Boolean).join("・"))}</small></div>${act("/admin/device", { id: d.id, action: "authorize", value: "0" }, "開通", { kind: "b1", icon: "check" })}</li>`).join("")}</ul>`, { cls: "hot" })
    : "";
  return `
    <header class="ph"><h2>授權</h2></header>
    ${waiting}
    ${card("誰可以看", `
      ${hidden({ _fields: "auth" })}
      ${sw("requireActivation", "只有開通的電視才能看", "打開後，沒開通或到期的電視拿不到頻道。打開之前先按「開通所有現有電視」，不然家裡現在的電視會被鎖在外面。", config.requireActivation)}
      <label class="fl"><span>啟動畫面標題</span><input type="text" id="activationTitle" name="activationTitle" maxlength="60" value="${esc(config.activationTitle || "")}"></label>
      <label class="fl"><span>啟動畫面說明<small>可以換行；放歡迎語、怎麼找你</small></span><textarea id="activationText" name="activationText" rows="3" maxlength="500">${esc(config.activationText || "")}</textarea></label>
      <label class="fl short"><span>啟動碼位數（6～12）</span><input type="number" id="codeDigits" name="codeDigits" min="6" max="12" value="${esc(Math.max(6, config.codeDigits || 8))}"></label>
      <button type="submit" class="b b1">${icon("check")}<span>儲存授權設定</span></button>`, { form: "/admin/save", right: config.requireActivation ? tag("已啟用", "on") : tag("未啟用，誰都能看") })}`;
}

export function renderCodesSection(ctx) {
  const list = Array.isArray(ctx.codes) ? ctx.codes : [];
  const now = Date.now();
  const unused = list.filter((c) => c && c.status === "unused").length;
  const used = list.filter((c) => c && c.status === "used").length;
  return `
    ${card("產生啟動碼", `
      ${hidden({ action: "gen_batch" })}
      <div class="cols"><label class="fl"><span>幾組</span><input type="number" name="count" value="1" min="1" max="200"></label><label class="fl"><span>可用幾天（0＝永久）</span><input type="number" name="days" value="0" min="0"></label></div>
      <label class="fl"><span>備註（選填）</span><input type="text" name="note" maxlength="60" placeholder="例如：王先生、二樓房間"></label>
      <button class="b b1">${icon("plus")}<span>產生啟動碼</span></button>`, { form: "/admin/codes" })}
    ${card("開通所有現有電視", act("/admin/device", { action: "authorize_all", value: "0" }, "全部開通（永久）", { icon: "check", confirm: "把目前所有的電視都設為已開通（永久）？" }), { sub: "把現在清單上的電視一次全部開通。" })}
    ${card("啟動碼清單", `
      ${list.length > 8 ? `<input type="search" class="find" id="codeSearch" placeholder="找啟動碼、備註、綁定的電視" aria-label="搜尋啟動碼">` : ""}
      ${list.length ? `<div class="chips" id="codeFilters">${[["all", "全部"], ["unused", "未使用"], ["used", "已啟用"], ["expired", "已到期"], ["revoked", "已撤銷"]].map(([f, l], i) => `<button type="button" class="chip${i ? "" : " on"}" data-act="code-filter" data-f="${f}">${l}</button>`).join("")}</div>` : ""}
      <div id="codeList" class="codes">${list.length ? list.map((c) => renderCodeRow(c, now)).join("") : `<p class="none">還沒有啟動碼，用上面的表單產生。</p>`}</div>
      <div class="row"><a class="b b2" href="/admin/export?what=codes">${icon("down")}<span>匯出 CSV</span></a>${unused > 0 ? act("/admin/codes", { action: "delete_unused_all" }, "刪除全部未使用的", { kind: "b3", icon: "trash", confirm: `刪除全部 ${unused} 組未使用的啟動碼？` }) : ""}</div>`,
      { right: list.length ? `<span class="n">未用 ${unused}・已用 ${used}・共 ${list.length}</span>` : "" })}`;
}

export function renderCodeRow(c, now) {
  const code = String(c && c.code != null ? c.code : "");
  const status = c && c.status ? c.status : "unused";
  const note = String(c && c.note ? c.note : "");
  const device = String(c && c.device ? c.device : "");
  const expireAt = c && c.expireAt ? c.expireAt : "";
  const days = c && typeof c.days === "number" ? c.days : 0;
  const expired = status === "used" && expireAt && (Date.parse(expireAt) || 0) <= now;
  const key = status === "revoked" ? "revoked" : status === "used" ? (expired ? "expired" : "used") : "unused";
  const badge = { revoked: tag("已撤銷", "bad"), expired: tag("已到期", "bad"), used: tag("已啟用"), unused: tag("未使用", "on") }[key];
  const term = status === "unused" ? (days > 0 ? days + " 天" : "永久") : expireAt ? "到期 " + formatTaipeiFull(expireAt) : "永久";
  const meta = [device ? "綁定 " + device : "", term, c && c.createdAt ? "建立 " + formatTaipeiFull(c.createdAt) : "", note].filter(Boolean).join("・");
  return `<div class="code" data-status="${key}" data-search="${esc((code + " " + note + " " + device).toLowerCase())}">
    <button type="button" class="cv" data-copy="${esc(code)}" title="按一下複製">${esc(code)}</button>${badge}<p>${esc(meta)}</p>
    <div class="row">${status !== "revoked" ? act("/admin/codes", { code, action: "revoke" }, "撤銷", { kind: "b4", confirm: `撤銷啟動碼 ${code}？${device ? "綁定的電視也會停用。" : ""}` }) : ""}${act("/admin/codes", { code, action: "delete" }, "刪除", { kind: "b4", confirm: `刪除啟動碼 ${code}？` })}</div>
  </div>`;
}

/* ================================================================
 *  電視（裝置）
 * ================================================================ */

export function renderDevicesSection(ctx) {
  const { config, ota } = ctx;
  const nowMs = Date.now();
  const list = sortDevices(Array.isArray(ctx.devices) ? ctx.devices : [], nowMs);
  const latest = ota && ota.version ? ota.version : 0;
  const isOn = (d) => onlineState(d, nowMs) === "online";
  const online = list.filter(isOn).length;
  const onBackup = list.filter((d) => d.ln === 1 && isOn(d)).length;
  const stall = list.filter((d) => isOn(d) && ["bad", "warn"].includes(smoothness(d, nowMs).level)).length;
  const oldver = latest ? list.filter((d) => verNum(d.v) && verNum(d.v) < latest).length : 0;
  const unauth = config.requireActivation ? list.filter((d) => !devAuthed(d, nowMs)).length : 0;
  const blocked = list.filter((d) => d.blocked).length;
  if (!list.length) {
    return `<header class="ph"><h2>電視</h2></header>${ctx.devicesError
      ? `<p class="nb warn">電視清單讀取失敗（資料庫暫時不能用，或今天的免費額度用完了）。這不代表電視有問題，過一會兒再按右上角重新整理。</p>`
      : `<ol class="steps first"><li>在電視盒的瀏覽器打開 <code>${esc(ctx.origin)}/dl/latest.apk</code>，下載後安裝。</li><li>打開「偉電視」。</li><li>幾秒內它就會出現在這裡，再幫它取個名字。</li></ol>`}`;
  }
  const chips = [["all", "全部", list.length], ["online", "開著", online], ["offline", "關著", list.length - online], ["unauth", "未開通", unauth], ["blocked", "已封鎖", blocked], ["oldver", "舊版 App", oldver], ["backup", "走備援線路", onBackup], ["stall", "播放卡頓", stall]]
    .filter(([f, , n]) => list.length > 6 && (f === "all" || (n > 0 && n < list.length)));
  const stale = list.filter((d) => nowMs - (Date.parse(d.lastSeen) || 0) > 30 * DAY).length;
  // 同一個地點的排在一起；沒設地點的放最後
  const places = [...new Set(list.map((d) => String(d.group || "")).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
  const groups = places.map((p) => [p, list.filter((d) => d.group === p)]).concat([[places.length ? "其他" : "", list.filter((d) => !d.group)]]).filter((g) => g[1].length);
  const cmdOpts = Object.keys(CMD_TYPES).filter((k) => k !== "tune").map((k) => `<option value="${k}">${CMD_TYPES[k]}</option>`).join("");
  return `
    <div class="split">
      <aside class="rail">
        <header class="ph"><h2>電視</h2><span class="n">${online} 台開著・共 ${list.length} 台</span></header>
        ${list.length > 6 ? `<input type="search" class="find" id="devSearch" placeholder="找名字、頻道、機型" aria-label="搜尋電視">` : ""}
        ${chips.length > 1 ? `<div class="chips" id="devFilters">${chips.map(([f, l, n], i) => `<button type="button" class="chip${i ? "" : " on"}" data-act="dev-filter" data-f="${f}">${l}（${n}）</button>`).join("")}</div>` : ""}
        <div id="devList">${groups.map(([p, ds]) => `${p ? `<h4 class="place">${esc(p)}</h4>` : ""}${ds.map((d) => railRow(d, ctx, latest, nowMs)).join("")}`).join("")}</div>
        <p class="none" id="devEmpty" hidden>沒有符合的電視</p>
        <details class="more bulk"><summary>一次操作全部電視</summary>
          <form method="POST" action="/admin/device" data-confirm="確定送出給所有電視？" class="inl">${hidden({ action: "cmd_all" })}<select name="value" aria-label="要做的事">${cmdOpts}</select><button class="b b2"><span>送出</span></button></form>
          <div class="row">${act("/admin/device", { action: "autostart_all", value: "on" }, "全部開機自動打開", { confirm: "讓所有電視開機都自動打開偉電視？" })}${act("/admin/device", { action: "autostart_all", value: "off" }, "全部不要", { confirm: "讓所有電視開機都不要自動打開偉電視？" })}
          <a class="b b2" href="/admin/export?what=devices">${icon("down")}<span>CSV</span></a>${stale ? act("/admin/device", { action: "delete_stale" }, `清掉 30 天沒開的（${stale}）`, { kind: "b3", confirm: `刪除 ${stale} 台超過 30 天沒上線的紀錄？` }) : ""}</div>
        </details>
      </aside>
      <div class="detail" id="devDetail">${list.map((d) => renderDeviceDetail(d, ctx, latest, nowMs, places)).join("")}</div>
    </div>`;
}

function railRow(d, ctx, latest, nowMs) {
  const st = onlineState(d, nowMs);
  const { config } = ctx;
  const authed = devAuthed(d, nowMs);
  const sm = smoothness(d, nowMs);
  const backup = d.ln === 1 && st === "online";
  const stall = st === "online" && (sm.level === "bad" || sm.level === "warn");
  const old = !!(latest && verNum(d.v) && verNum(d.v) < latest);
  const s = d.blocked ? "blocked" : config.requireActivation && !authed ? "new" : st === "online" ? "on" : st;
  const line2 = s === "on" ? d.now || "開著" : s === "blocked" ? "已封鎖" : s === "new" ? "等你開通" : relativeTime(d.lastSeen, nowMs) || "還沒開過";
  const search = [d.id, d.nick, d.m, d.now, d.group, d.note].filter(Boolean).join(" ").toLowerCase();
  return `<a class="rr" href="#devices/${esc(encodeURIComponent(d.id))}" data-dev="${esc(d.id)}" data-s="${s}" data-ch="${esc(s === "on" ? d.now || "" : "")}" data-search="${esc(search)}" data-online="${st === "online" ? 1 : 0}" data-authed="${authed ? 1 : 0}" data-blocked="${d.blocked ? 1 : 0}" data-oldver="${old ? 1 : 0}" data-backup="${backup ? 1 : 0}" data-stall="${stall ? 1 : 0}">
    <span class="scr"><span class="pic"></span></span><span class="rt"><b>${esc(devName(d))}</b><small>${esc(line2)}</small></span>${sm.level === "bad" && st === "online" ? tag("常卡", "bad") : backup ? tag("備援", "warn") : ""}</a>`;
}

/** 小時遮罩 → 一條路徑：從凌晨 4 點排到隔天 3 點，連續的小時併成一格 */
function hourPath(mask) {
  let d = "";
  for (let x = 0; x < 24; x++) {
    let n = 0;
    while (x + n < 24 && (mask >>> ((x + n + 4) % 24)) & 1) n++;
    if (n) { d += `M${x} 0h${n}v1h-${n}z`; x += n; }
  }
  return d;
}

/** 作息圖：14 天 × 24 小時，有開電視的時段亮起來 */
function lifeChart(d, nowMs) {
  const grid = dayGrid(d, nowMs);
  const has = grid.filter((x) => x.mask).length;
  if (!has) return `<p class="none">從新版管理中心上線後開始記錄，明天就看得到作息。</p>`;
  const usual = usualOpen(d, nowMs);
  return `<div class="life"><div class="lh"><span></span>${[4, 8, 12, 16, 20, 0].map((h) => `<i style="--h:${(h + 20) % 24}">${h}</i>`).join("")}</div>
    ${grid.map((g, r) => `<div class="lr${g.today ? " now" : ""}" title="${g.label}（${g.dow}）${g.mask ? ` ${g.first} 打開，看了 ${fmtMin(g.minutes)}` : " 沒開"}"><span>${g.today ? "今天" : g.label}</span><b style="--n:${r}">${g.mask ? `<svg viewBox="0 0 24 1" preserveAspectRatio="none"><path d="${hourPath(g.mask)}"/></svg>` : ""}</b></div>`).join("")}
  </div>${usual != null ? `<p class="sub">平常大約 <b>${minText(usual)}</b> 打開電視。</p>` : `<p class="sub">再累積幾天，就能算出平常幾點打開。</p>`}`;
}

function reminderRow(r, dev, nowMs) {
  const s = dev ? reminderStatus(r, dev, nowMs) : { state: "", at: "" };
  const txt = { off: "今天不提醒", wait: "還沒到", ok: `今天 ${s.at} 按了知道了`, shown: `今天 ${s.at} 有顯示，還沒按`, miss: "今天沒顯示（電視沒開）" }[s.state];
  return `<li class="${r.on ? s.state : "off"}"><b class="t">${esc(r.hm)}</b><div><p>${esc(r.text)}</p><small>${esc(daysText(r.days))}${dev ? "・" + (r.on ? txt : "已暫停") : (r.on ? "" : "・已暫停")}</small></div>${act("/admin/reminders", { action: "toggle", id: r.id }, r.on ? "暫停" : "恢復", { kind: "b4" })}${act("/admin/reminders", { action: "delete", id: r.id }, "刪除", { kind: "b4", confirm: `刪除提醒「${r.text}」？` })}</li>`;
}

/** 新增提醒的表單；to = 指定裝置（單台），devs = 讓人勾選哪幾台（通知分頁） */
function reminderForm(to, devs) {
  const pick = devs && devs.length > 1
    ? `<fieldset class="who"><legend>哪幾台電視<small>都不勾＝全部</small></legend>${devs.map((d) => `<label class="tick"><input type="checkbox" name="to" value="${esc(d.id)}"><span>${esc(devName(d))}</span></label>`).join("")}</fieldset>`
    : "";
  return `<form method="POST" action="/admin/reminders" class="remf" data-reset>${hidden({ action: "add" })}${to ? hidden({ to }) : ""}
      <div class="cols"><label class="fl short"><span>幾點</span><input type="time" name="hm" required value="08:00"></label><label class="fl grow"><span>提醒什麼</span><input type="text" name="text" maxlength="60" required placeholder="例如：吃血壓藥" list="remIdeas"></label></div>
      <fieldset class="days"><legend>星期幾</legend>${["一", "二", "三", "四", "五", "六", "日"].map((x, i) => `<label class="tick"><input type="checkbox" name="day" value="${i + 1}" checked><span>${x}</span></label>`).join("")}</fieldset>
      ${pick}
      ${sw("nag" + (to ? "-" + to : ""), "30 分鐘沒按「知道了」就通知我", "用「警示」分頁設定的 Telegram 通知", false).replace(/name="nag[^"]*"/, 'name="nag"')}
      <button class="b b1">${icon("plus")}<span>加入提醒</span></button></form>`;
}

export function renderDeviceDetail(d, ctx, latest, nowMs, places) {
  const { config } = ctx;
  const hp = ctx.homeProxy;
  const id = String(d && d.id != null ? d.id : "");
  const nick = String(d && d.nick ? d.nick : "");
  const title = devName(d);
  const blocked = !!d.blocked;
  const st = onlineState(d, nowMs);
  const on = st === "online";
  const authActive = devAuthed(d, nowMs);
  const dExpired = d.authorized === true && !authActive;
  const authText = d.authorized !== true ? "未開通" : dExpired ? "已到期" : d.expireAt ? "到 " + formatTaipeiFull(d.expireAt) : "永久";
  const hasAuto = typeof d.autostart === "boolean";
  const autoOn = hasAuto ? d.autostart : !!config.autostart;
  const isOld = !!(latest && verNum(d.v) && verNum(d.v) < latest);
  const fsEff = effectiveFontScale(d, config);
  const fsOwn = d.fontScale || "";
  const cmd = pendingCmd(d, nowMs);
  const sm = smoothness(d, nowMs);
  const ph = playHealth(d, nowMs);
  const s = blocked ? "blocked" : config.requireActivation && !authActive ? "new" : on ? "on" : st;
  const ln = typeof d.ln === "number" ? d.ln : null;
  const today = todayOf(d, nowMs);
  const msg = String(d.msg || "");

  let line;
  if (ln == null) line = ["線路", "未回報（舊版 App）", ""];
  else {
    const lines = effectiveLines(config, hp || null, d.ip, nowMs);
    const homeTag = (ln === 0 && lines.homeProxy === "primary") || (ln === 1 && lines.homeProxy === "backup") ? "（家用代理）" : "";
    line = ln === 1 ? ["線路", "備援線路" + homeTag + (d.lnAt ? "・" + relativeTime(d.lnAt, nowMs) + "切換" : ""), "warn"] : ["線路", "主線路" + homeTag, ""];
  }
  const facts = [
    ["流暢度", sm.level === "unknown" ? sm.text : [sm.text].concat(smoothDetail(d)).join("・"), sm.level === "bad" ? "bad" : sm.level === "warn" ? "warn" : ""],
    ["播放", ph.level === "unknown" ? "未回報（舊版 App）" : ph.text, ph.level === "bad" ? "bad" : ph.level === "warn" ? "warn" : ""],
    line,
    ["頻道清單", d.lastResultAt ? (d.lastOk ? `${d.lastCount != null ? d.lastCount : 0} 台・${relativeTime(d.lastResultAt, nowMs)}載入` : `載入失敗・${relativeTime(d.lastResultAt, nowMs)}`) : "未回報", d.lastResultAt && !d.lastOk ? "bad" : ""],
    ["最後上線", (relativeTime(d.lastSeen, nowMs) || "-") + `（${formatTaipeiFull(d.lastSeen)}）`, ""],
    ["App 版本", (d.v || "-") + (isOld ? "（可更新）" : ""), isOld ? "warn" : ""],
    ["機型", d.m || "-", ""],
    ["字體", fontShort(fsEff) + (fsOwn ? "（這台）" : "（跟全部一樣）") + (d.fs && d.fs !== fsEff ? "・電視目前 " + fontShort(d.fs) : ""), ""],
    ["授權", authText, config.requireActivation && !authActive ? "bad" : ""],
    ["網路位址", d.ip || "-", ""],
    ["第一次上線", d.firstSeen ? formatTaipeiFull(d.firstSeen) : "-", ""],
    ["App 已開", typeof d.up === "number" ? fmtMin(d.up) : "-", ""],
    ["編號", id, ""],
  ];
  const tags = [];
  if (blocked) tags.push(tag("已封鎖", "bad"));
  else if (config.requireActivation && !authActive) tags.push(tag(dExpired ? "已到期" : "未開通", "bad"));
  if (on && sm.level === "bad") tags.push(tag("常卡", "bad"));
  if (on && ln === 1) tags.push(tag("備援線路中", "warn"));
  if (isOld) tags.push(tag("舊版 App", "warn"));
  if (d.watch === true) tags.push(tag("重點監控"));
  if (d.care === true) tags.push(tag("報平安"));

  const pend = cmd
    ? `<div class="nb warn">等電視收到：<b>${esc(CMD_TYPES[cmd.type] || cmd.type)}${cmd.type === "tune" ? " " + esc(cmd.arg) + " 台" : ""}</b>（${esc(relativeTime(d.cmd.at, nowMs))}送出）${act("/admin/device", { id, action: "clearcmd" }, "取消", { kind: "b4" })}</div>`
    : d.lastAck ? `<p class="sub">上次「${esc(CMD_TYPES[d.lastAck.type] || d.lastAck.type)}${d.lastAck.type === "tune" ? " " + esc(d.lastAck.arg) : ""}」在 ${esc(relativeTime(d.lastAck.at, nowMs))}完成。</p>` : "";
  const nowLine = blocked ? "已封鎖，看不到頻道" : s === "new" ? (dExpired ? "授權到期了" : "新的電視，等你開通") : on ? (d.now ? `正在看 <b>${esc(d.now)}</b>` : "開著，還沒回報在看哪一台") : `沒開，${esc(relativeTime(d.lastSeen, nowMs) || "還沒有紀錄")}${d.now ? `在看 ${esc(d.now)}` : ""}`;
  const todayLine = today ? `今天 ${today.first} 打開，看了 ${fmtMin(today.minutes)}` : Array.isArray(d.days) && d.days.length ? "今天還沒開" : "";
  const rems = cleanReminders(config.reminders).filter((r) => !r.to.length || r.to.includes(id));
  const care = careState(d, nowMs);
  const fsOptions = [["", "跟全部一樣（" + fontShort(config.fontScale) + "）"]].concat(FONT_SCALE_OPTIONS).map(([v, l]) => `<option value="${v}"${fsOwn === v ? " selected" : ""}>${l}</option>`).join("");
  const canDrive = !blocked && s !== "new";
  const oldApp = verNum(d.v) > 0 && verNum(d.v) < APP_CARE_VER;

  return `<article class="dv" data-dev="${esc(id)}" data-s="${s}" data-ch="${esc(on ? d.now || "" : "")}" hidden>
    <div class="dvt">
      <button type="button" class="back" data-act="dev-back" aria-label="回到清單">${icon("back")}<span>全部電視</span></button>
      <span class="scr big"><span class="pic"></span><span class="cap"><b class="no"></b><span class="cn">${esc(on ? d.now || "" : "")}</span></span></span>
      <div class="dvi"><h2>${esc(title)}</h2><p class="nowl">${nowLine}</p><p class="prog"></p>${todayLine ? `<p class="tdy">${esc(todayLine)}</p>` : ""}${tags.length ? `<p class="tgs">${tags.join("")}</p>` : ""}
        <div class="row">${s === "new" ? act("/admin/device", { id, action: "authorize", value: "0" }, "開通這台", { kind: "b1", icon: "check" }) : ""}${canDrive ? `<button type="button" class="b b1" data-act="picker" data-dev="${esc(id)}" data-name="${esc(title)}">${icon("zap")}<span>幫他換台</span></button>${act("/admin/device", { id, action: "cmd", value: "reload" }, "重新載入", { icon: "refresh", title: "讓這台重新抓清單並繼續播放" })}` : ""}${blocked ? act("/admin/device", { id, action: "unblock" }, "解除封鎖", { kind: "b1" }) : ""}</div>
        ${pend}
      </div>
    </div>
    ${card("在電視上留言", `
      ${hidden({ id, action: "message" })}
      ${msg ? `<p class="nb">電視上顯示中：「${esc(msg)}」</p>` : ""}
      <div class="chips say1">${["吃飯了", "記得吃藥", "回我電話", "早點睡"].map((x) => `<button type="button" class="chip" data-act="fill" data-v="${x}">${x}</button>`).join("")}</div>
      <label class="fl"><span class="vh">留言內容</span><input type="text" name="value" maxlength="200" placeholder="寫給${esc(title)}的話" value="${esc(msg)}"></label>
      <div class="row"><button class="b b1">${icon("send")}<span>送到電視</span></button><label class="tick"><input type="checkbox" name="level" value="warn"${d.msgLevel === "warn" ? " checked" : ""}><span>用警告的顏色</span></label>${msg ? `<button class="b b2" name="action" value="clearmsg"><span>收掉留言</span></button>` : ""}</div>`, { form: "/admin/device", icon: "chat" })}
    ${card("定時提醒", `${oldApp ? `<p class="nb warn">這台的 App 是 ${esc(d.v)}，更新到 1.0.0.${APP_CARE_VER} 才會跳出提醒。下次打開電視會提示更新。</p>` : ""}${rems.length ? `<ul class="rems">${rems.map((r) => reminderRow(r, d, nowMs)).join("")}</ul>` : ""}<details class="more"${rems.length ? "" : " open"}><summary>加一則提醒</summary>${reminderForm(id)}</details>`, { icon: "remind", sub: "時間到了，電視畫面會跳出大字，按遙控器的 OK 就收起來。電視要開著才看得到。" })}
    ${card("作息", `${lifeChart(d, nowMs)}
      <div class="row">${act("/admin/device", { id, action: "care", value: d.care === true ? "off" : "on" }, d.care === true ? "關閉報平安" : "開啟報平安", { kind: d.care === true ? "b2" : "b1", icon: "life" })}<p class="sub">${d.care === true ? (care.state === "ok" ? `今天 ${esc(care.first)} 已經打開電視。` : care.state === "none" ? "作息資料還不夠，再幾天就會開始看。" : care.state === "late" ? "今天比平常晚很多，還沒開。" : "還沒到平常開電視的時間。") : "平常開電視的時間過了 2 小時還沒開，就傳 Telegram 給你。"}</p></div>`, { icon: "life" })}
    ${card("修一下", `<div class="row">${act("/admin/device", { id, action: "cmd", value: "restart" }, "重新啟動 App", { icon: "refresh", confirm: `重新啟動 ${title} 的偉電視？約 3 秒黑畫面後自動回到播放。` })}${act("/admin/device", { id, action: "cmd", value: "clearcache" }, "清掉快取再載入", { icon: "fix" })}</div>`, { icon: "fix", sub: "畫面怪怪的先按「重新載入」，還是不行再重新啟動。約 90 秒內生效。" })}
    ${card("這台的設定", `
      <form method="POST" action="/admin/device" class="inl">${hidden({ id, action: "rename" })}<label class="fl"><span>名字</span><input type="text" name="value" maxlength="40" placeholder="例如：客廳、阿嬤房" value="${esc(nick)}"></label><button class="b b2"><span>改名</span></button></form>
      <form method="POST" action="/admin/device" class="inl">${hidden({ id, action: "place" })}<label class="fl"><span>放在哪裡</span><input type="text" name="value" maxlength="20" placeholder="例如：老家、台北" value="${esc(d.group || "")}" list="places"></label><button class="b b2"><span>儲存</span></button></form>
      <form method="POST" action="/admin/device" class="inl">${hidden({ id, action: "note" })}<label class="fl"><span>備註（只有你看得到）</span><input type="text" name="value" maxlength="120" value="${esc(d.note || "")}"></label><button class="b b2"><span>儲存</span></button></form>
      <form method="POST" action="/admin/device" class="inl">${hidden({ id, action: "fontscale" })}<label class="fl"><span>字的大小</span><select name="value">${fsOptions}</select></label><button class="b b2"><span>套用</span></button></form>
      <div class="row">${act("/admin/device", { id, action: "autostart", value: autoOn ? "off" : "on" }, `開機自動打開：${autoOn ? "開" : "關"}${hasAuto ? "" : "（跟全部一樣）"}`, { title: "按一下切換" })}${act("/admin/device", { id, action: "watch", value: d.watch === true ? "off" : "on" }, d.watch === true ? "取消重點監控" : "設為重點監控", { title: "離線太久就用 Telegram 通知你" })}</div>`, { icon: "tune" })}
    ${card("授權", `<div class="row end">
        <form method="POST" action="/admin/device" class="inl">${hidden({ id, action: "authorize" })}<label class="fl short"><span>開通幾天（0＝永久）</span><input type="number" name="value" value="0" min="0"></label><button class="b b2"><span>${d.authorized === true ? "重設期限" : "開通"}</span></button></form>
        ${d.authorized === true ? act("/admin/device", { id, action: "deauthorize" }, "撤銷授權", { kind: "b3", confirm: `撤銷 ${title} 的授權？綁定的啟動碼會一併作廢。` }) : ""}${blocked ? "" : act("/admin/device", { id, action: "block" }, "封鎖這台", { kind: "b3", confirm: `封鎖 ${title}？約 90 秒內停播。` })}</div>`, { icon: "shield", right: tag(authText, config.requireActivation && !authActive ? "bad" : authActive ? "on" : "") })}
    ${card("詳細資料", `<dl class="kv">${facts.map((f) => `<div class="${f[2]}"><dt>${f[0]}</dt><dd>${esc(f[1])}</dd></div>`).join("")}</dl><div class="row">${act("/admin/device", { id, action: "delete" }, "刪除這台的紀錄", { kind: "b3", icon: "trash", confirm: `刪除 ${title} 的紀錄？它下次打開會重新登記，名字和授權要重設。` })}</div>`, { icon: "info" })}
  </article>`;
}

/* ================================================================
 *  通知
 * ================================================================ */

export function renderNoticePanel(ctx) {
  const { config } = ctx;
  const nowMs = Date.now();
  const devs = sortDevices(Array.isArray(ctx.devices) ? ctx.devices : [], nowMs);
  const mOn = config.marquee && config.marqueeUntil && (Date.parse(config.marqueeUntil) || 0) > nowMs;
  const nOn = config.notice && (!config.noticeUntil || (Date.parse(config.noticeUntil) || 0) > nowMs);
  const rems = cleanReminders(config.reminders);
  const oldTv = devs.filter((d) => !d.blocked && verNum(d.v) > 0 && verNum(d.v) < APP_CARE_VER && nowMs - (Date.parse(d.lastSeen) || 0) < 14 * DAY);
  const name = (id) => devName(devs.find((d) => d.id === id) || { id });
  return `
    <header class="ph"><h2>通知</h2></header>
    <div class="live"><div class="mock" aria-hidden="true"><span class="scr"><span class="pic" data-pic="first"></span><span class="mk-n" id="mkNotice">${esc(nOn ? config.notice : "")}</span><span class="mk-m${mOn ? "" : " none"}"><span id="mkMarquee">${esc(mOn ? config.marquee : "")}</span></span></span><p>電視上看起來的樣子，邊打字邊看</p></div>
    <div>
    ${card("跑馬燈", `
      ${hidden({ _fields: "marquee" })}
      <label class="fl"><span class="vh">跑馬燈文字</span><textarea id="f-marquee" name="marquee" rows="2" maxlength="300" placeholder="例如：今晚 11 點維護 10 分鐘">${esc(config.marquee || "")}</textarea></label>
      <label class="fl short"><span>播幾分鐘${mOn ? "<small>留空＝維持原到期時間，只改文字</small>" : ""}</span><input type="number" id="marqueeMinutes" name="marqueeMinutes" min="0" value="${mOn ? "" : 30}" placeholder="${mOn ? "維持原到期（剩 " + Math.max(1, Math.round((Date.parse(config.marqueeUntil) - nowMs) / 60000)) + " 分）" : "30"}"></label>
      <div class="row"><button type="submit" class="b b1">${icon("send")}<span>開始播</span></button>${mOn ? `<button type="submit" class="b b3" formaction="/admin/system" name="action" value="clear_marquee"><span>立即停止</span></button>` : ""}</div>`,
      { form: "/admin/save", sub: "在所有電視的底部滾動，時間到自己消失。適合臨時的事。", right: mOn ? tag("播放中，到 " + formatTaipeiTime(config.marqueeUntil), "on") : "" })}
    ${card("公告", `
      ${hidden({ _fields: "notice" })}
      <label class="fl"><span class="vh">公告文字</span><textarea id="f-notice" name="notice" rows="2" maxlength="500" placeholder="例如：有問題打給我 0912-345-678">${esc(config.notice || "")}</textarea></label>
      <label class="fl short"><span>幾小時後撤下（0＝一直放著）${nOn && config.noticeUntil ? "<small>留空＝維持原到期時間</small>" : ""}</span><input type="number" id="noticeHours" name="noticeHours" min="0" step="0.5" value="${config.notice && config.noticeUntil ? "" : 0}" placeholder="${config.notice && config.noticeUntil ? "維持原到期（剩 " + Math.max(0.5, Math.round(((Date.parse(config.noticeUntil) - nowMs) / 3600000) * 2) / 2) + " 小時）" : "0"}"></label>
      <div class="row"><button type="submit" class="b b1">${icon("check")}<span>儲存公告</span></button>${nOn ? `<button type="submit" class="b b3" formaction="/admin/system" name="action" value="clear_notice"><span>撤下公告</span></button>` : ""}</div>`,
      { form: "/admin/save", sub: "開機和換台時顯示幾秒。適合長期提醒，例如你的電話。", right: nOn ? tag("顯示中", "on") : "" })}
    </div></div>
    ${card("定時提醒", `${oldTv.length ? `<p class="nb warn">${oldTv.length === devs.length ? "電視" : esc(oldTv.slice(0, 3).map(devName).join("、")) + (oldTv.length > 3 ? ` 等 ${oldTv.length} 台` : "")}的 App 還沒更新到 1.0.0.${APP_CARE_VER}，更新後才會跳出提醒。</p>` : ""}
      ${rems.length ? `<ul class="rems all">${rems.map((r) => reminderRow(r, null, nowMs).replace("</small>", `・${r.to.length ? esc(r.to.map(name).join("、")) : "全部電視"}</small>`)).join("")}</ul>` : ""}
      <details class="more"${rems.length ? "" : " open"}><summary>加一則提醒</summary>${reminderForm("", devs)}</details>`, { icon: "remind", sub: "吃藥、量血壓、倒垃圾。時間到了電視會跳出大字，按遙控器的 OK 收起來。" })}
    ${card("聯絡我們的 QR 圖", `
      <div class="qr">${config.contactQrVer > 0 ? `<img src="/asset/qr?v=${esc(config.contactQrVer)}" alt="目前的聯絡 QR 圖">` : ""}<div>
      <form method="POST" action="/admin/upload" enctype="multipart/form-data" data-reset><label class="fl"><span>${config.contactQrVer > 0 ? "換一張" : "選圖片"}<small>PNG 或 JPG，小於 2MB</small></span><input type="file" name="file" accept="image/*" required></label><button type="submit" class="b b2">${icon("up")}<span>上傳</span></button></form>
      <form method="POST" action="/admin/save" class="inl">${hidden({ _fields: "contact" })}<label class="fl"><span>圖旁邊的字</span><input type="text" id="contactText" name="contactText" maxlength="200" placeholder="例如：掃碼加 LINE 找我" value="${esc(config.contactText || "")}"></label><button type="submit" class="b b2"><span>儲存</span></button></form>
      ${config.contactQrVer > 0 ? act("/admin/upload", { action: "remove" }, "移除圖片", { kind: "b3", confirm: "移除 QR 圖？" }) : ""}</div></div>`, { sub: "顯示在輸入啟動碼的畫面和資訊頁，家人掃了就能找到你。" })}
    <datalist id="remIdeas">${["吃血壓藥", "吃藥", "量血壓", "喝水", "倒垃圾", "看醫生", "打針"].map((x) => `<option value="${x}">`).join("")}</datalist>
    <datalist id="places">${[...new Set(devs.map((d) => d.group).filter(Boolean))].map((p) => `<option value="${esc(p)}">`).join("")}</datalist>`;
}

/* ================================================================
 *  警示（Telegram）
 * ================================================================ */

export function renderAlertsPanel(ctx) {
  const { config, mon } = ctx;
  const nowMs = Date.now();
  const devs = Array.isArray(ctx.devices) ? ctx.devices : [];
  const ready = telegramReady(config);
  const hasToken = isValidTgToken(config.tgBotToken);
  const rules = [
    [`直播源壞了超過 ${config.alertSourceMin} 分鐘，和恢復的時候`, true],
    ["電視載入頻道失敗", config.alertBoxFail !== false],
    ["電視一直卡（連續約 10 分鐘）", config.alertStall !== false],
    [`重點監控的電視離線超過 ${config.alertDeviceOfflineMin} 分鐘：${devs.filter((d) => d.watch === true).map(devName).join("、") || "還沒指定"}`, devs.some((d) => d.watch === true)],
    [`報平安，平常的時間過 2 小時還沒開電視：${devs.filter((d) => d.care === true).map(devName).join("、") || "還沒指定"}`, devs.some((d) => d.care === true)],
    ["提醒 30 分鐘沒按「知道了」", cleanReminders(config.reminders).some((r) => r.on && r.nag)],
  ];
  return `
    <header class="ph"><h2>警示</h2>${act("/admin/alerts", { action: "run" }, "現在檢查一次", { icon: "play" })}</header>
    <div class="big-state ${ready ? "ok" : "warn"}"><b>${ready ? "已啟用" : "還沒啟用"}</b><p>${ready ? `出事會傳 Telegram 給你${config.alertQuiet ? `（${esc(config.alertQuiet)} 點不吵你，只記錄）` : ""}。` : "監控照樣每 5 分鐘在跑，但沒有人會收到通知。照下面三步接上 Telegram，不必等長輩打電話來。"}</p></div>
    ${card("什麼時候通知你", `<ul class="rules">${rules.map(([t, on]) => `<li class="${on && ready ? "on" : ""}">${icon(on ? "check" : "pause")}<span>${esc(t)}</span></li>`).join("")}</ul>`, { sub: "重點監控、報平安到「電視」分頁，點那一台設定。" })}
    ${card("發生過的事", renderAlertRows(mon && mon.log, nowMs, 40), { right: mon && mon.log && mon.log.length ? act("/admin/alerts", { action: "clear_log" }, "清除", { kind: "b4", confirm: "清除全部警示紀錄？" }) : "" })}
    ${card("這 24 小時的訊號", renderHistoryStrip(mon, nowMs))}
    ${card("接上 Telegram", `
      ${hidden({ _fields: "alerts" })}
      <details class="more"${hasToken ? "" : " open"}><summary>怎麼拿 Bot Token 和 Chat ID（3 步，約 2 分鐘）</summary><ol class="steps">
        <li>在 Telegram 找 <b>@BotFather</b>，傳 <code>/newbot</code>，照它說的取名字，會給你一串 <b>Token</b>，貼到下面。</li>
        <li>找到剛建的機器人，按 <b>Start</b>（機器人不能主動先找你）。想發到家人群組，就把它加進群組、在群組說一句話。</li>
        <li>找 <b>@userinfobot</b> 按 Start，它會回你的 <b>Chat ID</b>（群組是負數）。貼到下面，按「測試發送」，手機收到就成功。</li></ol></details>
      ${sw("alertsEnabled", "用 Telegram 通知我", "關掉時照樣記錄，只是不傳訊息", config.alertsEnabled)}
      <label class="fl"><span>Bot Token<small>${hasToken ? "已設定，為了安全不顯示。要換就貼新的，留空維持不變" : "從 @BotFather 取得"}</small></span><input type="password" id="tgBotToken" name="tgBotToken" autocomplete="off" placeholder="${hasToken ? "已設定，留空不變" : "123456789:AAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}"></label>
      ${hasToken ? `<label class="tick"><input type="checkbox" id="clearTg" name="clearTg"><span>清除已儲存的 Token</span></label>` : ""}
      <label class="fl"><span>Chat ID<small>個人是正數，群組是負數</small></span><input type="text" id="tgChatId" name="tgChatId" inputmode="numeric" value="${esc(config.tgChatId || "")}" placeholder="123456789"></label>
      <div class="cols"><label class="fl"><span>直播源壞幾分鐘才通知<small>多半 5～15 分內自己修好，建議 10</small></span><input type="number" id="alertSourceMin" name="alertSourceMin" min="5" max="120" value="${esc(config.alertSourceMin || 10)}"></label>
      <label class="fl"><span>重點電視離線幾分鐘才通知<small>長輩會關電視，別設太短，建議 180</small></span><input type="number" id="alertDeviceOfflineMin" name="alertDeviceOfflineMin" min="30" max="1440" value="${esc(config.alertDeviceOfflineMin || 180)}"></label></div>
      <label class="fl short"><span>不要吵我的時段（選填）<small>台灣時間「起-迄」整點，例如 23-7</small></span><input type="text" id="alertQuiet" name="alertQuiet" value="${esc(config.alertQuiet || "")}" placeholder="23-7"></label>
      ${sw("alertBoxFail", "電視載入頻道失敗時通知", "每台每小時最多一則", config.alertBoxFail !== false)}
      ${sw("alertStall", "電視一直卡的時候通知", "連續約 10 分鐘都常卡才通知，每台每小時最多一則", config.alertStall !== false)}
      <div class="row"><button type="submit" class="b b1">${icon("check")}<span>儲存警示設定</span></button><button type="submit" class="b b2" formaction="/admin/alerts" name="action" value="test">${icon("send")}<span>測試發送</span></button></div>`, { form: "/admin/save", attrs: ' id="alertsForm"' })}`;
}

/* ================================================================
 *  系統
 * ================================================================ */

export function renderSystemPanel(ctx) {
  const { config, ota, hasGithubToken, origin, audit, hist } = ctx;
  const nowMs = Date.now();
  const devs = Array.isArray(ctx.devices) ? ctx.devices : [];
  const fsOptions = FONT_SCALE_OPTIONS.map(([v, l]) => `<option value="${v}"${config.fontScale === v ? " selected" : ""}>${l}</option>`).join("");
  const latest = ota && ota.version ? ota.version : 0;
  const ver = {};
  for (const d of devs) ver[d.v || "未知"] = (ver[d.v || "未知"] || 0) + 1;
  const vers = Object.entries(ver).sort((a, b) => verNum(b[0]) - verNum(a[0]));
  const verList = vers.length ? `<ul class="vers">${vers.map(([v, n]) => `<li class="${latest && verNum(v) < latest ? "old" : ""}"><b>${esc(v)}</b><i style="--w:${n / devs.length}"></i><span>${n} 台</span></li>`).join("")}</ul>` : "";
  let app;
  if (!hasGithubToken) {
    app = `<p class="nb warn">還沒設定 <code>GITHUB_TOKEN</code>，電視不會自動收到新版。到 Cloudflare → 這個 Worker → Settings → Variables and Secrets 新增 Secret <code>GITHUB_TOKEN</code>（只給 App 倉庫 Contents 唯讀）。</p>`;
  } else if (!ota) {
    app = `<p class="nb warn">目前查不到新版（權杖權限不足，或還沒有發佈過）。</p>`;
  } else {
    app = `<p class="relname">${esc(ota.name)}<small>${ota.publishedAt ? esc(formatTaipeiFull(ota.publishedAt)) + " 發佈・" : ""}${(ota.size / 1024 / 1024).toFixed(1)} MB</small></p><p class="notes1">${esc((ota.notes || "").slice(0, 600)) || "（沒有更新說明）"}</p>`;
  }
  const histList = Array.isArray(hist) ? hist : [];
  const histRows = histList.length
    ? `<ol class="hists">${histList.map((h, i) => {
        const next = i === 0 ? config : histList[i - 1];   // 這份被「下一份」取代時改了什麼
        const changed = diffConfigKeys(h, next).filter((k) => k !== "reminders").map(configLabel);   // 提醒不跟著版本走
        const url = (u) => esc(maskToken(u).slice(0, 90) + (u.length > 90 ? "…" : ""));
        return `<li><b>v${esc(h.version != null ? h.version : "?")}</b><div><p>${changed.length ? "之後改了：" + esc(changed.join("、")) : "與後一版相同"}</p><small>${esc(formatTaipeiFull(h.updatedAt))}</small><code>${h.subscriptionUrl ? url(h.subscriptionUrl) : "（無直播源）"}</code>${h.backupSubscriptionUrl ? `<code>備援 ${url(h.backupSubscriptionUrl)}</code>` : ""}</div>${act("/admin/system", { action: "restore_config", idx: i }, "還原成這版", { kind: "b4", confirm: `把設定還原成 v${h.version} 的內容？會另存成新版本，可再還原回來。` })}</li>`;
      }).join("")}</ol>`
    : `<p class="none">每次儲存設定會自動留一份，最多 12 份。</p>`;
  const auditList = Array.isArray(audit) ? audit : [];
  return `
    <header class="ph"><h2>系統</h2></header>
    ${card("所有電視的設定", `
      ${hidden({ _fields: "system" })}
      <label class="fl"><span>字的大小<small>「自動」＝電視放大 1.4 倍、手機平板標準。長輩看不清楚就選「大」或「特大」；單獨一台到「電視」分頁改</small></span><select id="fontScale" name="fontScale">${fsOptions}</select></label>
      ${sw("showClock", "右上角顯示時鐘", "時間以網路校時為準，不靠電視盒自己的時鐘", config.showClock)}
      ${sw("autoVolume", "音量拉平", "每一台的大小聲差很多時，自動調到差不多（App 1.0.0.31 起）", config.autoVolume !== false)}
      ${sw("autostart", "開機自動打開偉電視", "單獨一台可以到「電視」分頁改", config.autostart)}
      ${sw("otaEnabled", "有新版 App 時提示更新", "關掉後所有電視都不會跳出更新視窗", config.otaEnabled !== false)}
      <label class="fl short"><span>多久重抓一次頻道清單（分鐘）<small>10～1440；留言、換台這些不受影響</small></span><input type="number" id="pollIntervalMinutes" name="pollIntervalMinutes" min="10" max="1440" value="${esc(config.pollIntervalMinutes)}"></label>
      ${sw("forceRefresh", "強制刷新", "電視每次報到都重載清單；平常請關著", config.forceRefresh)}
      <button type="submit" class="b b1">${icon("check")}<span>儲存系統設定</span></button>`, { form: "/admin/save" })}
    ${card("App 版本", `${app}${verList}${hasGithubToken ? act("/admin/system", { action: "ota_refresh" }, "重新讀取最新版", { icon: "refresh" }) : ""}`)}
    ${card("設定的歷史", histRows, { sub: "改錯直播源、誤刪公告都能退回。", right: `<span class="n">目前 v${esc(config.version)}</span>` })}
    ${card("備份與搬家", `
      <div class="row"><a class="b b2" href="/admin/export?what=config">${icon("down")}<span>匯出設定</span></a><a class="b b2" href="/admin/export?what=devices">${icon("down")}<span>電視清單 CSV</span></a><a class="b b2" href="/admin/export?what=codes">${icon("down")}<span>啟動碼 CSV</span></a></div>
      <form method="POST" action="/admin/upload" enctype="multipart/form-data" data-reset data-confirm="匯入會覆蓋目前設定（舊設定會留在歷史，可還原）。確定？" class="inl">${hidden({ action: "import_config" })}<label class="fl"><span>匯入設定檔</span><input type="file" name="file" accept="application/json,.json" required></label><button type="submit" class="b b2">${icon("up")}<span>匯入並套用</span></button></form>`, { sub: "匯出的檔案含直播源和 Telegram 的權杖，請收好。" })}
    ${card("操作紀錄", auditList.length ? `<ol class="aud">${auditList.slice(0, 40).map((a) => `<li><time>${esc(formatTaipeiFull(a.at).slice(5))}</time><span>${esc(a.what)}</span><small>${esc(a.ip || "")}</small></li>`).join("")}</ol>${act("/admin/system", { action: "clear_audit" }, "清除紀錄", { kind: "b4", confirm: "清除全部操作紀錄？" })}` : `<p class="none">還沒有操作紀錄。</p>`)}
    ${card("連線端點", `<dl class="kv">${[["電視設定", "/api/config"], ["對時", "/api/time"], ["健康檢查", "/api/health"], ["版本查詢", "/api/update"], ["APK 下載", "/dl/latest.apk"], ["家用備援登記", "/api/home-proxy"]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}<div><dt>管理中心版本</dt><dd>${BUILD}</dd></div></dl>`, { sub: `都在 ${esc(origin)} 底下。` })}
    <form method="POST" action="/admin/logout" class="out" data-native><button class="b b2">${icon("exit")}<span>在這台登出</span></button></form>`;
}
