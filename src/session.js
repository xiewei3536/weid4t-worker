/**
 * 偉電視（WeiTV）管理中心 — 登入工作階段
 * ----------------------------------------------------------------
 * 登入頁輸入管理密碼 → 發一張 30 天的簽章 cookie，之後不必再跳瀏覽器帳密框。
 *   cookie 內容：<到期毫秒>.<亂數>.<HMAC-SHA256>；簽章金鑰由管理密碼導出，改密碼＝所有人立即登出。
 *   伺服器不存任何工作階段（不花 KV），cookie 帶 HttpOnly、Secure、SameSite=Lax。
 * Basic Auth 照樣可用（舊書籤、腳本，以及「用瀏覽器記住的密碼」登入）。
 */

import { timingSafeEqual } from "./lib.js";

export const SESSION_COOKIE = "weitv_s";
const SESSION_MS = 30 * 86400000;
/** 剩不到這麼久就順便換一張新的（常用的人不會突然被登出） */
const RENEW_MS = 20 * 86400000;

const enc = new TextEncoder();

function b64url(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(password, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode("weitv-session|" + password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

function readCookie(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

function cookieHeader(request, value, maxAgeSec) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${secure}`;
}

/** 發一張新的登入 cookie（Set-Cookie 標頭值） */
export async function issueSession(request, password, nowMs) {
  const exp = (nowMs || Date.now()) + SESSION_MS;
  const rnd = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const body = exp + "." + rnd;
  return cookieHeader(request, body + "." + (await sign(password, body)), Math.floor(SESSION_MS / 1000));
}

export function clearSession(request) {
  return cookieHeader(request, "", 0);
}

/** 檢查 cookie。回 { ok, renew }：renew = 快到期了，呼叫端可順便換新 */
export async function checkSession(request, password, nowMs) {
  const raw = readCookie(request, SESSION_COOKIE);
  const m = /^(\d{13,15})\.([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]{40,60})$/.exec(raw);
  if (!m || !password) return { ok: false, renew: false };
  const exp = Number(m[1]);
  const now = nowMs || Date.now();
  if (!(exp > now) || exp - now > SESSION_MS + 60000) return { ok: false, renew: false };
  const want = await sign(password, m[1] + "." + m[2]);
  if (!timingSafeEqual(m[3], want)) return { ok: false, renew: false };
  return { ok: true, renew: exp - now < RENEW_MS };
}
