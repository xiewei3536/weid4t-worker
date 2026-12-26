/**
 * 偉電視（WeiTV）管理中心 — 單頁：公開首頁、登入、尚未設定密碼、沒有 JS 時的結果頁
 * ----------------------------------------------------------------
 * 共用同一張「彩條檢驗圖」背景（public/ui/page.css）。登入前色帶是暗的，每打一個字就亮一條。
 */

import { escapeHtml as esc, formatTaipeiFull, htmlResponse } from "./lib.js";
import { icon, wMark } from "./brand.js";
import { ASSET_V } from "./asset_v.js";

const card = `<div class="tc" aria-hidden="true"><div class="t1">${"<i></i>".repeat(7)}</div><div class="t2">${"<i></i>".repeat(7)}</div><div class="t3">${"<i></i>".repeat(6)}</div></div>`;

function shell(title, cls, body, head) {
  return `<!DOCTYPE html><html lang="zh-Hant-TW"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#08080A"><title>${esc(title)}</title><link rel="icon" href="/asset/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/ui/icon-180.png"><link rel="manifest" href="/manifest.webmanifest">${head || `<meta name="robots" content="noindex,nofollow">`}
<style>@font-face{font-family:WHead;src:url(/ui/head.woff2?v=${ASSET_V}) format("woff2");font-weight:900;font-display:swap}@font-face{font-family:WNum;src:url(/ui/num.woff2?v=${ASSET_V}) format("woff2");font-weight:800;font-display:swap}</style>
<link rel="stylesheet" href="/ui/page.css?v=${ASSET_V}"></head><body class="${cls}">${card}<main class="id">${body}</main></body></html>`;
}

/** 公開首頁：只有品牌與入口，不透露任何頻道或裝置資訊 */
export function landingHtml(origin) {
  const og = `<meta name="robots" content="noindex"><meta name="description" content="家裡每一台電視，都看得到。"><meta property="og:type" content="website"><meta property="og:site_name" content="偉電視"><meta property="og:title" content="偉電視"><meta property="og:description" content="家裡每一台電視，都看得到。"><meta property="og:url" content="${esc(origin)}/"><meta property="og:image" content="${esc(origin)}/ui/og.png?v=${ASSET_V}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">`;
  return shell("偉電視", "lit", `${wMark("xl")}<h1>偉電視</h1><p>家裡每一台電視，都看得到。</p><a class="go" href="/admin">進入管理中心</a>`, og);
}

export function loginHtml(opt) {
  opt = opt || {};
  return shell("偉電視・登入", "dim", `${wMark("xl")}<h1>偉電視</h1>
    <form method="POST" action="/admin/login" id="login" autocomplete="on"><input type="text" name="username" value="admin" autocomplete="username" hidden><label class="vh" for="pw">管理密碼</label>
      <div class="pw"><input type="password" id="pw" name="password" autocomplete="current-password" placeholder="管理密碼" required autofocus${opt.locked ? " disabled" : ""}><button type="submit" aria-label="登入"${opt.locked ? " disabled" : ""}>${icon("next")}</button></div>
      <p class="err" id="err" role="alert">${esc(opt.error || "")}</p></form>
    <p class="alt"><a href="/admin?basic=1">用瀏覽器記住的舊密碼登入</a></p><script src="/ui/login.js?v=${ASSET_V}" defer></script>`);
}

export function setupPasswordHtml() {
  return shell("偉電視・還差最後一步", "dim wide", `${wMark("lg")}<h1>還差最後一步：設定管理密碼</h1>
    <ol><li>到 Cloudflare 後台 → <b>Workers &amp; Pages</b> → 點開這個 Worker</li><li>切到 <b>Settings</b> → 找到 <b>Variables and Secrets</b></li><li>按 <b>+ Add</b>，Type 選 <b>Secret</b></li><li>Variable name 填 <code>ADMIN_PASSWORD</code>，Value 填你想要的密碼</li><li>按 <b>Deploy</b>，等十幾秒，再重新整理這一頁</li></ol>
    <p>用指令也可以：<code>npx wrangler secret put ADMIN_PASSWORD</code></p>`);
}

/* ────────────────────────── 沒有 JS 時的結果頁 ────────────────────────── */

export function renderResultPage(success, message, config) {
  return htmlResponse(shell(success ? "偉電視・完成" : "偉電視・沒有成功", success ? "lit" : "bad", `${wMark("lg")}<h1>${success ? "完成" : "沒有成功"}</h1><p class="msg">${esc(message)}</p>
    <p class="fine">設定版本 v${esc(config && config.version)}・${esc(formatTaipeiFull((config && config.updatedAt) || new Date().toISOString()))}</p><a class="go" href="/admin">返回管理中心</a>`), success ? 200 : 400);
}

export function renderCodesResultPage(codes, days, note) {
  const list = Array.isArray(codes) ? codes : [];
  return htmlResponse(shell("偉電視・啟動碼已產生", "lit", `${wMark("lg")}<h1>已產生 ${list.length} 組啟動碼</h1>
    <p>${days > 0 ? "可用 " + days + " 天" : "永久有效"}${note ? "・" + esc(note) : ""}</p><textarea readonly rows="${Math.min(10, Math.max(2, list.length))}">${esc(list.join("\n"))}</textarea><a class="go" href="/admin">返回管理中心</a>`), 200);
}
