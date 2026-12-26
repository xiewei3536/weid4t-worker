/**
 * 偉電視（WeiTV）管理中心 — 頻道目錄
 * ----------------------------------------------------------------
 * 把訂閱清單整理成「台號、台名、分類、播出畫面、台標」，給電視牆與看圖選台用。
 *   - 監控每 5 分鐘本來就會抓清單測播放，順手整理，不多打一次請求；內容變了才寫 KV（平常一天不到一次）。
 *   - 播出畫面（tvg-shot）是官方每 10 分鐘自動重拍的縮圖網址，由瀏覽器直接向官方圖片主機載入。
 */

import { CATALOG_KEY, jsonResponse, loadConfig } from "./lib.js";
import { getText, isLanUrl, workerFetch } from "./probe.js";

const MAX_CHANNELS = 600;

/** 頻道分類 → 色帶（0 白 1 黃 2 青 3 綠 4 洋紅 5 紅 6 藍）。別家清單的分類名稱不同，用關鍵字對 */
const BAR_RULES = [
  [/新聞|財經|news/i, 1],
  [/運動|體育|sport/i, 3],
  [/兒童|卡通|動漫|親子|青少年|kids/i, 6],
  [/音樂|綜藝|娛樂|music/i, 4],
  [/戲劇|電影|影劇|影集|紀錄|movie|drama/i, 5],
  [/旅遊|時尚|生活|探索|自然|知識|travel/i, 2],
];
export function barOf(group) {
  const g = String(group || "");
  for (const [re, i] of BAR_RULES) if (re.test(g)) return i;
  return 0;
}

/** 清單太長的分類名，畫面上用短的 */
export function shortGroup(group) {
  const g = String(group || "").trim() || "其他";
  return { "戲劇、電影與紀錄片": "戲劇電影", "兒童與青少年": "兒童", "音樂綜藝": "音樂綜藝", "生活旅遊時尚": "生活旅遊", "新聞財經": "新聞財經", "運動健康生活": "運動" }[g] || g.slice(0, 8);
}

/** 清單沒帶 tvg-shot（直播源伺服器 2.5 以前）時：4gtv 的畫面網址就是頻道編號，照規則推 */
const shotFromId = (id) => (/^(4gtv|litv|media|fast)-[A-Za-z0-9_-]{2,40}$/.test(id) ? `https://4gtvimg2.4gtv.tv/4gtv-Image/Production/Channel/Live/${id}.jpg` : "");

const httpsOnly = (u) => (/^https:\/\/[^\s"<>]+$/i.test(String(u || "")) ? String(u) : "");

/** #EXTINF 一行裡的 key="value" 一次掃完（逐個欄位各跑一次正規式太花 CPU，排程的額度很小） */
function attrsOf(line) {
  const o = {};
  for (const m of line.matchAll(/([\w-]+)="([^"]*)"/g)) o[m[1].toLowerCase()] = m[2];
  return o;
}

/** M3U → [{ id, no, name, g, c, shot, art }]；沒有台號的清單用順序當台號（跟盒子一致） */
export function parseCatalog(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const a = attrsOf(line);
      const attr = (k) => a[k] || "";
      const comma = line.lastIndexOf(",");
      const name = (comma >= 0 ? line.slice(comma + 1) : attr("tvg-name")).trim();
      cur = { id: attr("tvg-id").slice(0, 80), no: parseInt(attr("tvg-chno"), 10) || 0, name: name.slice(0, 60), g: attr("group-title"), shot: httpsOnly(attr("tvg-shot")) || shotFromId(attr("tvg-id")), art: httpsOnly(attr("tvg-art")) || httpsOnly(attr("tvg-logo")) };
      continue;
    }
    if (line.startsWith("#") || !cur) continue;
    if (cur.name) {
      const n = out.length + 1;
      out.push({ id: cur.id || "ch" + n, no: cur.no > 0 ? cur.no : n, name: cur.name, g: shortGroup(cur.g), c: barOf(cur.g), shot: cur.shot, art: cur.art });
      if (out.length >= MAX_CHANNELS) break;
    }
    cur = null;
  }
  return out;
}

/** 訂閱網址的指紋（存在目錄裡判斷「換過來源沒」；不存網址本身，免得 token 多一份） */
async function urlTag(url) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(url || "")));
  return Array.from(new Uint8Array(d).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function loadCatalog(env) {
  try {
    const v = await env.CONFIG_KV.get(CATALOG_KEY, { type: "json" });
    return v && Array.isArray(v.list) ? v : null;
  } catch (_) {
    return null;
  }
}

/** 用剛抓到的清單文字更新目錄；內容沒變不寫 KV。回傳最新目錄（清單是空的就沿用舊的） */
export async function updateCatalog(env, subscriptionUrl, text, nowMs) {
  const list = parseCatalog(text);
  const prev = await loadCatalog(env);
  if (!list.length) return prev;
  const src = await urlTag(subscriptionUrl);
  if (prev && prev.src === src && JSON.stringify(prev.list) === JSON.stringify(list)) return prev;
  const doc = { v: 1, at: nowMs || Date.now(), src, list };
  try {
    await env.CONFIG_KV.put(CATALOG_KEY, JSON.stringify(doc));
  } catch (err) {
    console.error("頻道目錄寫入失敗:", err);
  }
  return doc;
}

/** GET /admin/channels：目錄；還沒有、或換過直播源就當場抓一次 */
export async function channelsResponse(env, force) {
  const config = await loadConfig(env);
  let cat = await loadCatalog(env);
  const url = String(config.subscriptionUrl || "").trim();
  if (url && !isLanUrl(url) && (force || !cat || cat.src !== (await urlTag(url)))) {
    try {
      const r = await getText(url, 10000);
      if (r.ok) cat = (await updateCatalog(env, url, r.text, Date.now())) || cat;
    } catch (_) {}
  }
  return jsonResponse({ ok: true, at: cat ? cat.at : 0, list: cat ? cat.list : [] });
}

/**
 * GET /admin/guide：節目表（直播源主機每次更新節目表時順便輸出的 guide.json），原樣轉給瀏覽器自己算「現在在播什麼」。
 * 直接串流不解析，不吃 Worker 的 CPU 額度；沒有這個檔的來源回空的節目表。
 */
export async function guideResponse(env) {
  const config = await loadConfig(env);
  const empty = () => jsonResponse({ v: 1, ch: {} }, 200, { "Cache-Control": "private, max-age=300" });
  const sub = String(config.subscriptionUrl || "").trim();
  if (!/^https?:\/\//i.test(sub) || isLanUrl(sub)) return empty();
  let token = "";
  let origin = "";
  try {
    const u = new URL(sub);
    token = u.searchParams.get("token") || "";
    origin = u.origin;
  } catch (_) {
    return empty();
  }
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), 8000);
  try {
    const r = await workerFetch(origin + "/guide.json" + (token ? "?token=" + encodeURIComponent(token) : ""), { signal: c.signal });
    if (!r.ok || !/json/i.test(r.headers.get("Content-Type") || "")) {
      if (r.body && r.body.cancel) await r.body.cancel().catch(() => {});
      return empty();
    }
    return new Response(r.body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, max-age=900", "X-Content-Type-Options": "nosniff" } });
  } catch (_) {
    return empty();
  } finally {
    clearTimeout(timer);
  }
}
