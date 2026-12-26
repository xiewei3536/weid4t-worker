/**
 * 偉電視（WeiTV）控制平面 — 管理頁後端（需登入：登入頁 cookie 或 Basic Auth）
 * ----------------------------------------------------------------
 * 所有 POST 動作同時支援：
 *   • 管理頁前端 fetch（帶 X-Requested-With: fetch）→ 回 JSON，前端 toast + 局部刷新
 *   • 傳統表單送出（無 JS）→ 回結果頁
 */

import {
  ADMIN_RL_MAX,
  ADMIN_RL_TTL_SEC,
  APP_CARE_VER,
  ASSIST_MS,
  CMD_TYPES,
  CODE_PREFIX,
  DEFAULT_CONFIG,
  DEVADM_PREFIX,
  DEVICE_PREFIX,
  FONT_SCALE_OPTIONS,
  ONLINE_MS,
  OTA_CACHE_KEY,
  QR_ASSET_KEY,
  appendAudit,
  clientIp,
  configLabel,
  csvCell,
  diffConfigKeys,
  escapeHtml,
  formatTaipeiFull,
  genHomeKey,
  htmlResponse,
  isValidFontScale,
  isValidHomeKey,
  jsonResponse,
  loadAudit,
  loadConfig,
  loadConfigHistory,
  homeProxyState,
  loadHomeProxy,
  maskToken,
  nowIso,
  parseFloatOr,
  parseIntOr,
  pushConfigHistory,
  rateLimited,
  relativeTime,
  saveConfig,
  timingSafeEqual,
  verNum,
  wantsJson,
} from "./lib.js";
import { authorizeDevice, genCodeString, getLatestRelease, loadCodes, loadDevice, loadDevices, saveDeviceAdmin } from "./api.js";
import { fetchSourceStatus, isValidTgToken, loadMonState, runMonitorTick, saveMonState, sendTelegram } from "./monitor.js";
import { renderAdminHtml, renderPartial } from "./ui.js";
import { loginHtml, renderCodesResultPage, renderResultPage, setupPasswordHtml } from "./pages.js";
import { getText, isLanUrl, pickProbeChannel, probeStream } from "./probe.js";
import { channelsResponse, guideResponse, loadCatalog } from "./catalog.js";
import { REMINDER_MAX, cleanReminder, cleanReminders, daysText } from "./care.js";
import { checkSession, clearSession, issueSession } from "./session.js";

const SAVE_FAIL = "存不進去：資料庫暫時不能用，或今天的免費額度用完了。過一會兒再試";

/* ================================================================
 *  驗證與安全
 * ================================================================ */

/**
 * 驗證登入：登入頁發的 cookie，或 Basic Auth（使用者名稱不限，密碼必須等於 env.ADMIN_PASSWORD）。
 * 回 { ok, setCookie, response }：
 *   通過   → ok:true；setCookie 有值代表要順便發／換 cookie（Basic 登入成功、或舊 cookie 快到期）
 *   未通過 → response 直接送出：fetch 模式回 JSON（relogin），一般瀏覽回登入頁（401，但不帶 WWW-Authenticate，
 *            瀏覽器就不會跳出醜醜的帳密框）；網址帶 ?basic=1 才跳帳密框，給「用瀏覽器記住的密碼」用
 * 同一 IP 密碼連錯 ADMIN_RL_MAX 次 → 10 分鐘內回 429（防暴力猜密碼，登入頁與 Basic 共用同一個計數）。
 */
export async function authenticate(request, env) {
  const expected = env.ADMIN_PASSWORD;
  if (!expected) return { ok: false, response: htmlResponse(setupPasswordHtml(), 200) };

  const sess = await checkSession(request, expected);
  if (sess.ok) return { ok: true, setCookie: sess.renew ? await issueSession(request, expected) : "" };

  const header = request.headers.get("Authorization") || "";
  let attempted = false;
  if (header.startsWith("Basic ")) {
    attempted = true;
    try {
      const decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6)), (c) => c.charCodeAt(0)));
      const idx = decoded.indexOf(":");
      const password = idx >= 0 ? decoded.slice(idx + 1) : "";
      if (timingSafeEqual(password, expected)) return { ok: true, setCookie: await issueSession(request, expected) };
    } catch (_) {}
  }
  if (attempted && (await rateLimited(env, "adm", clientIp(request), ADMIN_RL_MAX, ADMIN_RL_TTL_SEC))) {
    return { ok: false, response: tooManyTries(request) };
  }
  if (wantsJson(request)) {
    return { ok: false, response: jsonResponse({ ok: false, error: "需要重新登入", relogin: true }, 401) };
  }
  const url = new URL(request.url);
  if (url.searchParams.get("basic") === "1") {
    return {
      ok: false,
      response: new Response("需要授權（請輸入管理密碼）", {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Basic realm="WeiTV Admin", charset="UTF-8"',
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        },
      }),
    };
  }
  return { ok: false, response: htmlResponse(loginHtml({ error: attempted ? "密碼不對，再試一次" : "" }), 401) };
}

function tooManyTries(request) {
  const msg = "密碼錯誤次數過多，請 10 分鐘後再試";
  if (wantsJson(request)) return jsonResponse({ ok: false, error: msg }, 429, { "Retry-After": "600" });
  return htmlResponse(loginHtml({ error: msg, locked: true }), 429, { "Retry-After": "600" });
}

/** POST /admin/login：密碼對就發 cookie。沒有 JS 也能用（一般表單送出 → 303 回管理頁） */
export async function handleAdminLogin(request, env) {
  const expected = env.ADMIN_PASSWORD;
  if (!expected) return htmlResponse(setupPasswordHtml(), 200);
  const bad = csrfCheck(request);
  if (bad) return bad;
  const form = await readForm(request);
  const password = form ? String(form.get("password") || "") : "";
  if (password && timingSafeEqual(password, expected)) {
    const cookie = await issueSession(request, expected);
    if (wantsJson(request)) return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
    return new Response(null, { status: 303, headers: { Location: "/admin", "Set-Cookie": cookie, "Cache-Control": "no-store" } });
  }
  if (await rateLimited(env, "adm", clientIp(request), ADMIN_RL_MAX, ADMIN_RL_TTL_SEC)) return tooManyTries(request);
  if (wantsJson(request)) return jsonResponse({ ok: false, error: "密碼不對，再試一次" }, 401);
  return htmlResponse(loginHtml({ error: "密碼不對，再試一次" }), 401);
}

/** POST /admin/logout：清掉這台瀏覽器的 cookie */
export async function handleAdminLogout(request) {
  const bad = csrfCheck(request);
  if (bad) return bad;
  const cookie = clearSession(request);
  if (wantsJson(request)) return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
  return new Response(null, { status: 303, headers: { Location: "/admin", "Set-Cookie": cookie, "Cache-Control": "no-store" } });
}

/**
 * CSRF 防護：瀏覽器會自動附帶登入資訊，所以要擋掉「從別的網站發出的 POST」。
 * 現代瀏覽器帶 Sec-Fetch-Site；有帶且不是 same-origin/none 就拒絕。
 * 另外若帶 Origin，必須與本站相同。舊瀏覽器兩者都沒帶則放行。
 */
export function csrfCheck(request) {
  const site = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
  if (site && site !== "same-origin" && site !== "none") {
    return jsonResponse({ ok: false, error: "拒絕跨站請求" }, 403);
  }
  const origin = request.headers.get("Origin");
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host) {
        return jsonResponse({ ok: false, error: "拒絕跨站請求" }, 403);
      }
    } catch (_) {
      return jsonResponse({ ok: false, error: "拒絕跨站請求" }, 403);
    }
  }
  return null;
}

/** 通過驗證與 CSRF 後回傳 null，否則回傳要直接送出的 Response */
async function guard(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return auth.response;
  if (request.method === "POST") {
    const bad = csrfCheck(request);
    if (bad) return bad;
  }
  return null;
}

/** 依請求型態回 JSON 或結果頁 */
function respond(request, ok, message, extra, config) {
  if (wantsJson(request)) {
    return jsonResponse({ ok, message, ...(extra || {}) }, ok ? 200 : 400);
  }
  return renderResultPage(ok, message, config || { version: "-", updatedAt: nowIso() });
}

async function readForm(request) {
  try {
    return await request.formData();
  } catch (_) {
    return null;
  }
}

const str = (form, k) => (form.get(k) == null ? "" : String(form.get(k))).trim();

/* ================================================================
 *  頁面與局部刷新
 * ================================================================ */

/**
 * 組出畫面需要的資料。parts 指定要哪些區塊（省 KV 讀取與對外請求）：
 *   page（整頁）= 全部；partial 名稱 → 只載該區塊會用到的東西。
 */
const NEED = {
  page: ["devices", "codes", "ota", "status", "bstatus", "mon", "audit", "hist", "home", "homekey", "catalog"],
  overview: ["devices", "ota", "status", "bstatus", "mon", "home"],
  devices: ["devices", "ota", "home"],
  codes: ["codes"],
  source: ["devices", "status", "bstatus", "mon", "home"],
  home: ["home", "homekey"],
  auth: ["devices"],
  notice: ["devices"],
  system: ["ota", "audit", "hist", "devices"],
  alerts: ["devices", "mon"],
};

async function buildContext(request, env, parts) {
  const need = new Set();
  for (const p of parts) for (const n of NEED[p] || []) need.add(n);
  const config = await loadConfig(env);
  // 「家用備援」卡片第一次出現時自動產生登記金鑰（只寫這一欄，不升版本、不進歷史）
  if (need.has("homekey") && !config.homeProxyKey) {
    config.homeProxyKey = genHomeKey();
    try {
      await saveConfig(env, config);
      await appendAudit(env, request, "自動產生家用備援金鑰");
    } catch (err) {
      console.error("家用備援金鑰寫入失敗:", err);
      config.homeProxyKey = "";   // 沒存成功就別顯示（卡片會改顯示「產生金鑰」按鈕）
    }
  }
  const hasBackup = !!String(config.backupSubscriptionUrl || "").trim();
  let devicesError = false;
  const [devices, codes, ota, sourceStatus, backupStatus, mon, audit, hist, homeProxy, catalog] = await Promise.all([
    need.has("devices")
      ? loadDevices(env).catch((err) => { console.error("裝置列舉失敗:", err); devicesError = true; return []; })
      : Promise.resolve([]),
    need.has("codes") ? loadCodes(env) : Promise.resolve([]),
    need.has("ota") ? getLatestRelease(env).catch(() => null) : Promise.resolve(null),
    need.has("status") ? fetchSourceStatus(config.subscriptionUrl) : Promise.resolve(null),
    need.has("bstatus") && hasBackup ? fetchSourceStatus(config.backupSubscriptionUrl) : Promise.resolve(null),
    need.has("mon") ? loadMonState(env) : Promise.resolve(null),
    need.has("audit") ? loadAudit(env) : Promise.resolve([]),
    need.has("hist") ? loadConfigHistory(env) : Promise.resolve([]),
    need.has("home") ? loadHomeProxy(env) : Promise.resolve(null),
    need.has("catalog") ? loadCatalog(env) : Promise.resolve(null),
  ]);
  return {
    config, devices, codes, ota, sourceStatus, backupStatus, mon, audit, hist, homeProxy, catalog, devicesError,
    origin: new URL(request.url).origin,
    hasGithubToken: !!env.GITHUB_TOKEN,
  };
}

/** GET /admin */
export async function handleAdminPage(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  // 用瀏覽器帳密框登入成功（?basic=1）→ 發 cookie 後回乾淨網址
  if (url.searchParams.has("basic")) {
    return new Response(null, { status: 303, headers: { Location: "/admin", "Cache-Control": "no-store", ...(auth.setCookie ? { "Set-Cookie": auth.setCookie } : {}) } });
  }
  const ctx = await buildContext(request, env, ["page"]);
  return htmlResponse(renderAdminHtml(ctx), 200, auth.setCookie ? { "Set-Cookie": auth.setCookie } : null);
}

/**
 * GET /admin/partial?name=overview|devices|… → 單一區塊的 HTML；
 * name=overview,devices（逗號分隔多個，或帶 json=1）→ JSON { ok, version, parts:{名稱: HTML} }，一次讀好共用資料，少花 KV list 額度。
 */
export async function handleAdminPartial(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  const q = new URL(request.url).searchParams;
  const raw = q.get("name") || "";
  const names = [...new Set(raw.split(",").map((x) => x.trim()).filter(Boolean))];
  if (!names.length || names.some((n) => !(n in NEED) || n === "page")) return jsonResponse({ ok: false, error: "未知區塊" }, 404);
  const ctx = await buildContext(request, env, names);
  if (names.length > 1 || q.get("json") === "1") {
    const parts = {};
    for (const n of names) parts[n] = renderPartial(n, ctx);
    return jsonResponse({ ok: true, version: ctx.config.version, parts }, 200, { "X-Config-Version": String(ctx.config.version) });
  }
  return new Response(renderPartial(names[0], ctx), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Config-Version": String(ctx.config.version),
    },
  });
}

/** GET /admin/channels[?fresh=1]：頻道目錄（電視牆、看圖選台） */
export async function handleAdminChannels(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  return channelsResponse(env, new URL(request.url).searchParams.get("fresh") === "1");
}

/** GET /admin/guide：節目表（各台現在在播什麼） */
export async function handleAdminGuide(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  return guideResponse(env);
}

/* ================================================================
 *  POST /admin/reminders — 定時提醒（add / toggle / delete）
 *  不升設定版本、不進設定歷史：提醒每次心跳都會帶給盒子，常常在改，不該把 12 格的歷史洗掉。
 * ================================================================ */

export async function handleAdminReminders(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  const form = await readForm(request);
  if (!form) return respond(request, false, "表單解析失敗");
  const action = str(form, "action");
  const config = await loadConfig(env);
  const list = cleanReminders(config.reminders);
  const refresh = ["notice", "devices"];
  let msg = "";
  let next = list;

  if (action === "add") {
    const text = str(form, "text");
    const hm = str(form, "hm");
    const days = form.getAll("day").map(String).join("") || str(form, "days");
    if (!text) return respond(request, false, "請寫下要提醒什麼，例如「吃血壓藥」", null, config);
    if (!/^\d{1,2}:\d{2}$/.test(hm)) return respond(request, false, "請選提醒的時間", null, config);
    if (!/[1-7]/.test(days)) return respond(request, false, "請至少選一天", null, config);
    if (list.length >= REMINDER_MAX) return respond(request, false, `提醒最多 ${REMINDER_MAX} 則，請先刪掉不用的`, null, config);
    const r = cleanReminder({ text, hm, days, to: form.getAll("to").map(String).filter(Boolean), nag: form.get("nag") === "on" });
    if (!r) return respond(request, false, "時間不正確", null, config);
    next = list.concat(r);
    msg = `已加入提醒：${daysText(r.days)} ${r.hm}「${r.text}」${r.to.length ? `（${r.to.length} 台電視）` : "（全部電視）"}`;
  } else {
    const id = str(form, "id");
    const r = list.find((x) => x.id === id);
    if (!r) return respond(request, false, "找不到這則提醒（可能已經刪掉了）", { refresh }, config);
    if (action === "delete") {
      next = list.filter((x) => x.id !== id);
      msg = `已刪除提醒「${r.text}」`;
    } else if (action === "toggle") {
      next = list.map((x) => (x.id === id ? { ...x, on: !x.on } : x));
      msg = r.on ? `已暫停提醒「${r.text}」` : `已恢復提醒「${r.text}」`;
    } else return respond(request, false, `未知動作：${action}`, null, config);
  }
  try {
    await saveConfig(env, { ...config, reminders: cleanReminders(next) });
  } catch (_) {
    return respond(request, false, SAVE_FAIL, null, config);
  }
  await appendAudit(env, request, msg);
  return respond(request, true, msg, { refresh }, config);
}

/* ================================================================
 *  POST /admin/save — 分頁各自儲存（_fields 指明欄位組）
 * ================================================================ */

export async function handleAdminSave(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;

  const current = await loadConfig(env);
  const form = await readForm(request);
  if (!form) return respond(request, false, "表單解析失敗", null, current);

  const fields = str(form, "_fields") || "all";
  const updated = { ...current, version: (current.version || 0) + 1, updatedAt: nowIso() };
  const changes = [];

  if (fields === "all" || fields === "source") {
    const subscriptionUrl = str(form, "subscriptionUrl");
    if (!subscriptionUrl || !/^https?:\/\//i.test(subscriptionUrl)) {
      return respond(request, false, "訂閱網址格式不正確（必須以 http:// 或 https:// 開頭）", null, current);
    }
    if (subscriptionUrl.length > 2000) {
      return respond(request, false, "訂閱網址太長", null, current);
    }
    updated.subscriptionUrl = subscriptionUrl;
    changes.push("直播源");
    // 備援線路（選填）：表單沒帶這欄（舊版管理頁還開著 / 直接 POST）就維持原值，免得一存主線路就把備援清掉
    if (form.has("backupSubscriptionUrl")) {
      const backupSubscriptionUrl = str(form, "backupSubscriptionUrl");
      if (backupSubscriptionUrl && !/^https?:\/\//i.test(backupSubscriptionUrl)) {
        return respond(request, false, "備援訂閱網址格式不正確（必須以 http:// 或 https:// 開頭；不用備援請留空）", null, current);
      }
      if (backupSubscriptionUrl.length > 2000) {
        return respond(request, false, "備援訂閱網址太長", null, current);
      }
      if (backupSubscriptionUrl && backupSubscriptionUrl === subscriptionUrl) {
        return respond(request, false, "備援訂閱網址跟主訂閱網址一樣，請填另一條線路（不用備援請留空）", null, current);
      }
      updated.backupSubscriptionUrl = backupSubscriptionUrl;
      if (backupSubscriptionUrl !== (current.backupSubscriptionUrl || "")) changes.push("備援直播源");
    }
  }

  if (fields === "all" || fields === "notice") {
    updated.notice = String(form.get("notice") || "").slice(0, 500);
    const nhRaw = str(form, "noticeHours");
    if (!updated.notice) updated.noticeUntil = "";
    else if (nhRaw === "") updated.noticeUntil = current.noticeUntil || "";   // 留空 = 維持原到期（改錯字不會把限時公告變常駐）
    else {
      let nh = parseFloatOr(nhRaw, 0);
      if (nh < 0) nh = 0;
      updated.noticeUntil = nh > 0 ? new Date(Date.now() + nh * 3600000).toISOString() : "";
    }
    changes.push("公告");
  }

  if (fields === "all" || fields === "marquee") {
    updated.marquee = String(form.get("marquee") || "").replace(/\s+/g, " ").trim().slice(0, 300);
    const mmRaw = str(form, "marqueeMinutes");
    if (!updated.marquee) updated.marqueeUntil = "";
    else if (mmRaw === "" && current.marqueeUntil && (Date.parse(current.marqueeUntil) || 0) > Date.now()) updated.marqueeUntil = current.marqueeUntil;
    else {
      let mm = parseFloatOr(mmRaw, 30);
      if (mm < 0) mm = 0;
      updated.marqueeUntil = mm > 0 ? new Date(Date.now() + mm * 60000).toISOString() : "";
    }
    changes.push("跑馬燈");
  }

  if (fields === "all" || fields === "contact") {
    updated.contactText = String(form.get("contactText") || "").slice(0, 200);
    changes.push("聯絡文字");
  }

  if (fields === "all" || fields === "system") {
    let poll = parseIntOr(form.get("pollIntervalMinutes"), current.pollIntervalMinutes || 180);
    if (poll < 10) poll = 10;
    if (poll > 1440) poll = 1440;
    updated.pollIntervalMinutes = poll;
    updated.forceRefresh = form.get("forceRefresh") === "on";
    updated.autostart = form.get("autostart") === "on";
    updated.showClock = form.get("showClock") === "on";
    updated.otaEnabled = form.get("otaEnabled") === "on";
    updated.autoVolume = form.get("autoVolume") === "on";
    const fs = str(form, "fontScale");
    updated.fontScale = isValidFontScale(fs) ? fs : "auto";
    changes.push("系統設定");
  }

  if (fields === "all" || fields === "auth") {
    updated.requireActivation = form.get("requireActivation") === "on";
    updated.activationTitle = String(form.get("activationTitle") || "").slice(0, 60);
    updated.activationText = String(form.get("activationText") || "").slice(0, 500);
    let cd = parseIntOr(form.get("codeDigits"), current.codeDigits || 8);
    updated.codeDigits = Math.max(6, Math.min(12, cd));   // 4～5 位太好猜（200 組未用碼時每猜 2%），最低 6 位
    changes.push("授權設定");
  }

  if (fields === "home") {
    const role = str(form, "homeProxyRole");
    if (role !== "backup" && role !== "primary") return respond(request, false, "家用備援角色只能是「備援」或「優先」", null, current);
    updated.homeProxyRole = role;
    changes.push("家用備援角色");
  }

  if (fields === "alerts") {
    updated.alertsEnabled = form.get("alertsEnabled") === "on";
    const tok = str(form, "tgBotToken");
    if (form.get("clearTg") === "on") {
      updated.tgBotToken = "";
    } else if (tok) {
      if (!isValidTgToken(tok)) return respond(request, false, "Telegram Bot Token 格式不正確（應像 123456789:AAxxxxxxxx…，從 @BotFather 取得）", null, current);
      updated.tgBotToken = tok;
    } // 留空 = 沿用既有 token（畫面不會回填 token）
    const chat = str(form, "tgChatId").slice(0, 40);
    if (chat && !/^-?\d{1,20}$/.test(chat)) return respond(request, false, "Chat ID 應為數字（群組會是負數，例如 -1001234567890）", null, current);
    updated.tgChatId = chat;
    updated.alertSourceMin = Math.max(5, Math.min(120, parseIntOr(form.get("alertSourceMin"), current.alertSourceMin || 10)));
    updated.alertDeviceOfflineMin = Math.max(30, Math.min(1440, parseIntOr(form.get("alertDeviceOfflineMin"), current.alertDeviceOfflineMin || 180)));
    const quiet = str(form, "alertQuiet");
    if (quiet && !/^\d{1,2}\s*-\s*\d{1,2}$/.test(quiet)) return respond(request, false, "靜音時段格式為「起-迄」小時，例如 23-7", null, current);
    updated.alertQuiet = quiet.replace(/\s+/g, "");
    updated.alertBoxFail = form.get("alertBoxFail") === "on";
    updated.alertStall = form.get("alertStall") === "on";
    if (updated.alertsEnabled && (!updated.tgBotToken || !updated.tgChatId)) {
      return respond(request, false, "要開啟警示，Bot Token 與 Chat ID 都要填", null, current);
    }
    changes.push("警示設定");
  }

  try {
    await pushConfigHistory(env, current);
    await saveConfig(env, updated);
  } catch (err) {
    console.error("KV 寫入失敗:", err);
    return respond(request, false, SAVE_FAIL, null, current);
  }

  const what = changes.length ? changes.join("、") : "設定";
  let srcNote = "";
  if (fields === "source") {
    srcNote = "：" + maskToken(updated.subscriptionUrl).slice(0, 100);
    if ((updated.backupSubscriptionUrl || "") !== (current.backupSubscriptionUrl || "")) {
      srcNote += updated.backupSubscriptionUrl ? "；備援 " + maskToken(updated.backupSubscriptionUrl).slice(0, 80) : "；備援已移除";
    }
  }
  await appendAudit(env, request, `儲存${what}（v${updated.version}）${srcNote}`);
  return respond(
    request,
    true,
    `${what}已儲存` + (fields === "source" ? `，開著的電視約 90 秒內自己換過去（App 1.0.0.30 以前的最慢 ${updated.pollIntervalMinutes} 分鐘，想立刻換就按「全部重新載入頻道」）` : fields === "alerts" ? "" : "，開著的電視約 90 秒內套用"),
    { version: updated.version, refresh: ["overview", "system"].concat({ source: ["home", "source"], home: ["home"], alerts: ["alerts"], notice: ["notice"], marquee: ["notice"], auth: ["auth", "devices"] }[fields] || []), channels: fields === "source" },
    updated
  );
}

/* ================================================================
 *  POST /admin/test — 測試來源（回 JSON）
 *  抓清單之外，再照盒子的走法真的播一台（m3u8 → 切片），通過才算「來源正常」。
 *  IP 網址自動改連 sslip.io 對應網域（Cloudflare Worker 不能直連 IP，見 probe.js）。
 *  區網網址（家用代理）雲端連不到 → 回家用代理自己每 5 分鐘的實測結果；which=home（備援欄空白）同。
 * ================================================================ */

/** 家用代理登記紀錄裡給管理頁看的部分（含它自己的播放實測） */
function homeSummary(hp, nowMs) {
  if (!hp) return null;
  const st = homeProxyState(hp, nowMs);
  return {
    state: st,
    lanUrl: hp.lanUrl,
    version: hp.version || "",
    channels: hp.channels,
    healthy: hp.healthy !== false,
    lastSeen: hp.lastSeen,
    seenText: relativeTime(hp.lastSeen, nowMs),
    probe: hp.probe && typeof hp.probe === "object" ? hp.probe : null,
  };
}

export async function handleAdminTest(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;

  let targetUrl = "";
  let which = "";
  const form = await readForm(request);
  if (form) {
    targetUrl = str(form, "subscriptionUrl");
    which = str(form, "which");
  }
  const nowMs = Date.now();
  if ((!targetUrl && which === "home") || (targetUrl && isLanUrl(targetUrl))) {
    const [boxes, hp] = await Promise.all([summarizeBoxes(env), loadHomeProxy(env)]);
    return jsonResponse({ ok: true, lan: true, home: homeSummary(hp, nowMs), boxes });
  }
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return jsonResponse({ ok: false, error: "網址格式不正確" }, 400);
  }

  const boxes = await summarizeBoxes(env);

  try {
    const p = await getText(targetUrl, 10000);
    const text = p.text;
    const preview = parsePlaylistPreview(text);
    // 清單抓得到只代表 nginx 活著；再真的播一台（預設民視第一台）才知道 VPN / 代理 / 切片通不通
    let channel = "";
    let stream = null;
    if (p.ok && preview.count > 0) {
      const ch = pickProbeChannel(text, p.url);
      if (ch) {
        channel = ch.name;
        stream = await probeStream(ch.url);
      }
    }
    return jsonResponse({
      ok: true,
      httpStatus: p.status,
      httpOk: p.ok,
      channelCount: preview.count,
      bytes: text.length,
      ms: p.ms,
      looksLikeM3u: /#EXTM3U/i.test(text),
      epgUrl: preview.epgUrl,
      groups: preview.groups,
      sample: preview.sample,
      paused: preview.paused,
      channel,
      stream,
      boxes,
    });
  } catch (err) {
    const msg =
      err && err.name === "AbortError"
        ? "連線逾時（10 秒）"
        : "連線失敗：" + (err && err.message ? err.message : "未知錯誤");
    return jsonResponse({ ok: false, error: msg, boxes }, 200);
  }
}

/** 從 m3u 文字抓出頻道數、分類統計、前幾個頻道名與 EPG 網址 */
function parsePlaylistPreview(text) {
  const lines = String(text || "").split(/\r?\n/);
  const groups = {};
  const sample = [];
  const paused = [];
  let count = 0;
  let epgUrl = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTM3U")) {
      const m = line.match(/(?:x-tvg-url|url-tvg)="([^"]+)"/i);
      if (m) epgUrl = m[1];
      continue;
    }
    if (line.startsWith("#EXT-X-WEITV-PAUSED:")) {
      // 新版清單標出「官網暫時不給看、先不列」的台：#EXT-X-WEITV-PAUSED:<台號>,<台名>
      const body = line.slice("#EXT-X-WEITV-PAUSED:".length);
      const i = body.indexOf(",");
      if (i > 0 && paused.length < 40) paused.push(body.slice(i + 1).trim());
      continue;
    }
    if (!line.startsWith("#EXTINF")) continue;
    count++;
    const g = (line.match(/group-title="([^"]*)"/i) || [])[1] || "其他";
    groups[g] = (groups[g] || 0) + 1;
    const comma = line.lastIndexOf(",");
    const name = comma >= 0 ? line.slice(comma + 1).trim() : "";
    if (name && sample.length < 12) sample.push(name);
  }
  const groupList = Object.keys(groups)
    .map((k) => ({ name: k, count: groups[k] }))
    .sort((a, b) => b.count - a.count);
  return { count, epgUrl, groups: groupList, sample, paused };
}

/** 彙整盒子實測來源健康（雲端被擋時也有真實依據） */
async function summarizeBoxes(env) {
  let devices = [];
  try {
    devices = await loadDevices(env);
  } catch (_) {
    devices = [];
  }
  let reported = 0, ok = 0, maxCount = 0, recentMs = 0, recentAt = "", onBackup = 0;
  const nowMs = Date.now();
  for (const d of devices) {
    // 目前在線、且回報正走備援線路的盒子（ln=1）
    if (d && d.ln === 1 && nowMs - (Date.parse(d.lastSeen) || 0) < ONLINE_MS) onBackup++;
    if (!d || !d.lastResultAt) continue;
    reported++;
    const ms = Date.parse(d.lastResultAt) || 0;
    if (ms > recentMs) { recentMs = ms; recentAt = d.lastResultAt; }
    if (d.lastOk === true) {
      ok++;
      const c = typeof d.lastCount === "number" ? d.lastCount : 0;
      if (c > maxCount) maxCount = c;
    }
  }
  return { reported, ok, maxCount, recentAt, recentRel: recentAt ? relativeTime(recentAt) : "", onBackup };
}

/* ================================================================
 *  POST /admin/device — 裝置動作（只寫 devadm:<id>，心跳寫的 dev:<id> 不碰）
 * ================================================================ */

/** 讀某台的管理員紀錄（不存在時給空物件）；順便回傳合併後的顯示名 */
async function loadAdm(env, id) {
  const { dev, adm } = await loadDevice(env, id);
  if (!dev && !adm) return null;
  const a = { ...(adm || {}), id };
  const who = a.nick ? `${a.nick}（${id}）` : id;
  return { adm: a, who, dev };
}

export async function handleAdminDevice(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;

  const form = await readForm(request);
  if (!form) return respond(request, false, "表單解析失敗");

  const id = str(form, "id");
  const action = str(form, "action");
  const value = String(form.get("value") == null ? "" : form.get("value"));
  const level = str(form, "level");
  const arg = str(form, "arg");
  const refresh = ["devices", "overview"];

  // ── 批量動作（不針對單一 id）──
  if (action === "autostart_all") {
    const on = value === "on";
    const devices = await loadDevices(env);
    let n = 0;
    for (const dev of devices) {
      if (!dev || !dev.id) continue;
      try {
        const r = await loadAdm(env, dev.id);
        if (!r) continue;
        r.adm.autostart = on;
        r.adm.autostartAt = nowIso();
        await saveDeviceAdmin(env, dev.id, r.adm);
        n++;
      } catch (_) {}
    }
    await appendAudit(env, request, `全部裝置開機自啟設為「${on ? "開" : "關"}」（${n} 台）`);
    return respond(request, true, on ? `${n} 台電視開機會自動打開偉電視` : `${n} 台電視開機不會自動打開了`, { refresh });
  }

  if (action === "authorize_all") {
    let days = parseIntOr(value, 0);
    if (days < 0) days = 0;
    const expireAt = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : "";
    const devices = await loadDevices(env);
    let n = 0;
    for (const dev of devices) {
      if (!dev || !dev.id) continue;
      try {
        await authorizeDevice(env, dev.id, expireAt, "");
        n++;
      } catch (_) {}
    }
    await appendAudit(env, request, `一鍵授權所有裝置（${n} 台，${days > 0 ? days + " 天" : "永久"}）`);
    return respond(request, true, `已開通 ${n} 台電視（${days > 0 ? days + " 天" : "永久"}）`, { refresh: refresh.concat("auth") });
  }

  if (action === "cmd_all") {
    const type = value;
    if (!CMD_TYPES[type]) return respond(request, false, "未知指令");
    if (type === "tune" && !/^\d{1,4}$/.test(arg)) return respond(request, false, "請輸入頻道號碼（數字）");
    const devices = await loadDevices(env);
    let n = 0;
    const cmd = { id: "c" + Date.now().toString(36), type, arg, at: nowIso() };
    for (const dev of devices) {
      if (!dev || !dev.id || dev.blocked) continue;
      try {
        const r = await loadAdm(env, dev.id);
        if (!r) continue;
        r.adm.cmd = { ...cmd };
        await saveDeviceAdmin(env, dev.id, r.adm);
        n++;
      } catch (_) {}
    }
    await appendAudit(env, request, `對全部裝置送出「${CMD_TYPES[type]}」（${n} 台）`);
    return respond(request, true, `已通知 ${n} 台電視「${CMD_TYPES[type]}」，約 90 秒內執行`, { refresh });
  }

  if (action === "delete_stale") {
    // 刪除 30 天以上沒上線的裝置紀錄
    const devices = await loadDevices(env);
    const cutoff = Date.now() - 30 * 86400000;
    let n = 0;
    for (const dev of devices) {
      if (!dev || !dev.id) continue;
      if ((Date.parse(dev.lastSeen) || 0) < cutoff) {
        try {
          await env.CONFIG_KV.delete(DEVICE_PREFIX + dev.id);
          await env.CONFIG_KV.delete(DEVADM_PREFIX + dev.id);
          n++;
        } catch (_) {}
      }
    }
    await appendAudit(env, request, `清除 30 天未上線裝置（${n} 台）`);
    return respond(request, true, `已清掉 ${n} 台超過 30 天沒開的電視`, { refresh });
  }

  if (!id || !action) return respond(request, false, "少了電視編號或動作");

  if (action === "delete") {
    try {
      await env.CONFIG_KV.delete(DEVICE_PREFIX + id);
      await env.CONFIG_KV.delete(DEVADM_PREFIX + id);
    } catch (err) {
      return respond(request, false, "刪除失敗，請稍後再試");
    }
    await appendAudit(env, request, `刪除裝置 ${id}`);
    return respond(request, true, "已刪除這台的紀錄", { refresh });
  }

  let r = null;
  try {
    r = await loadAdm(env, id);
  } catch (_) {}
  if (!r) {
    return respond(request, false, `找不到這台電視（${id}），可能已經刪掉了`);
  }
  const adm = r.adm;
  const who = r.who;                                    // 操作紀錄用：暱稱（編號）
  const tv = adm.nick ? `「${adm.nick}」` : `${id} `;     // 畫面上的提示用：只講名字
  const soon = (Date.parse(adm.assistUntil) || 0) > Date.now() && verNum(r.dev && r.dev.v) >= APP_CARE_VER ? "幾秒內" : "約 90 秒內";   // 舊版 App 不認得快速報到

  let summary = "";
  let say = "";
  switch (action) {
    case "block":
      adm.blocked = true;
      summary = `封鎖 ${who}`;
      say = `${tv}已封鎖，${soon}停播`;
      break;
    case "unblock":
      adm.blocked = false;
      summary = `解除封鎖 ${who}`;
      say = `${tv}已解除封鎖，${soon}恢復`;
      break;
    case "message":
      adm.msg = value.slice(0, 200);
      adm.msgLevel = level === "warn" ? "warn" : "info";
      summary = adm.msg ? `留言給 ${who}：${adm.msg.slice(0, 40)}` : `收掉 ${who} 的留言`;
      say = adm.msg ? `留言${soon}會出現在${tv}` : `${tv}的留言收掉了`;
      break;
    case "clearmsg":
      adm.msg = "";
      adm.msgLevel = "info";
      summary = `收掉 ${who} 的留言`;
      say = `${tv}的留言收掉了`;
      break;
    case "rename":
      adm.nick = value.trim().slice(0, 40);
      summary = adm.nick ? `把 ${id} 命名為「${adm.nick}」` : `清除 ${id} 的名字`;
      say = adm.nick ? `改名為「${adm.nick}」` : "名字清掉了";
      break;
    case "autostart":
      adm.autostart = value === "on";
      adm.autostartAt = nowIso();
      summary = `${who} 開機自動打開設為「${adm.autostart ? "開" : "關"}」`;
      say = adm.autostart ? `${tv}開機會自動打開偉電視` : `${tv}開機不會自動打開了`;
      break;
    case "authorize": {
      let days = parseIntOr(value, 0);
      if (days < 0) days = 0;
      adm.authorized = true;
      adm.authedAt = nowIso();
      adm.expireAt = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : "";
      summary = `開通 ${who}（${days > 0 ? days + " 天" : "永久"}）`;
      say = `${tv}已開通（${days > 0 ? days + " 天" : "永久"}）`;
      break;
    }
    case "deauthorize":
      adm.authorized = false;
      adm.expireAt = "";
      // 綁定的啟動碼一併作廢，不然盒子重輸同一組碼就又回來了
      if (adm.codeUsed) {
        try {
          const ck = CODE_PREFIX + adm.codeUsed;
          const rec = await env.CONFIG_KV.get(ck, { type: "json" });
          if (rec && rec.status === "used" && rec.device === id) {
            rec.status = "revoked";
            await env.CONFIG_KV.put(ck, JSON.stringify(rec));
          }
        } catch (_) {}
      }
      summary = `撤銷 ${who} 的授權${adm.codeUsed ? "（原啟動碼一併作廢）" : ""}`;
      say = `${tv}的授權已撤銷${adm.codeUsed ? "，原本的啟動碼也作廢了" : ""}`;
      break;
    case "fontscale": {
      const fs = value.trim();
      if (fs && !isValidFontScale(fs)) return respond(request, false, "字體等級不正確");
      adm.fontScale = fs; // 空字串 = 跟隨全域
      const label = (FONT_SCALE_OPTIONS.find((o) => o[0] === fs) || ["", ""])[1];
      summary = fs ? `${who} 的字改成「${label}」` : `${who} 的字改回跟全部一樣`;
      say = fs ? `${tv}的字${soon}改成「${label}」` : `${tv}的字${soon}改回跟全部一樣`;
      break;
    }
    case "cmd": {
      const type = value.trim();
      if (!CMD_TYPES[type]) return respond(request, false, "未知指令");
      if (type === "tune" && !/^\d{1,4}$/.test(arg)) return respond(request, false, "請輸入頻道號碼（數字）");
      adm.cmd = { id: "c" + Date.now().toString(36), type, arg, at: nowIso() };
      const label = str(form, "label").slice(0, 40);   // 看圖選台會帶台名，訊息與紀錄看得懂換到哪一台
      summary = type === "tune" ? `幫 ${who} 換到 ${arg} ${label}`.trim() : `對 ${who} 送出「${CMD_TYPES[type]}」`;
      say = type === "tune" ? `${tv}${soon}換到 ${arg} ${label}`.trim() : `${tv}${soon}「${CMD_TYPES[type]}」`;
      break;
    }
    case "clearcmd":
      adm.cmd = null;
      summary = `取消 ${who} 還沒收到的指令`;
      say = "取消了，電視不會執行";
      break;
    case "care":
      adm.care = value === "on";
      summary = `${adm.care ? "開啟" : "關閉"} ${who} 的報平安`;
      say = adm.care ? `${tv}開始報平安：平常開電視的時間過了 2 小時還沒開，就通知你` : `${tv}不再報平安`;
      break;
    case "place":
      adm.group = value.replace(/\s+/g, " ").trim().slice(0, 20);
      summary = adm.group ? `把 ${who} 放到「${adm.group}」` : `清除 ${who} 的地點`;
      say = adm.group ? `${tv}放在「${adm.group}」` : `${tv}的地點清掉了`;
      break;
    case "note":
      adm.note = value.replace(/\s+/g, " ").trim().slice(0, 120);
      summary = `${adm.note ? "更新" : "清除"} ${who} 的備註`;
      say = adm.note ? "備註記下了" : "備註清掉了";
      break;
    case "assist":
      // 協助模式：這 10 分鐘內盒子每 10 秒報到一次。打開遙控時自動送出，不進操作紀錄（太吵）
      adm.assistUntil = new Date(Date.now() + ASSIST_MS).toISOString();
      say = `${tv}接下來 10 分鐘，指令${verNum(r.dev && r.dev.v) >= APP_CARE_VER ? "幾秒內" : "約 90 秒內"}就會到`;
      break;
    case "watch":
      adm.watch = value === "on";
      summary = `${adm.watch ? "設定" : "取消"} ${who} 為重點監控`;
      say = adm.watch ? `${tv}設為重點監控，離線太久會通知你` : `${tv}不再重點監控`;
      break;
    default:
      return respond(request, false, `未知動作：${action}`);
  }

  try {
    await saveDeviceAdmin(env, id, adm);
    // 授權後盒子紀錄改永久（未授權的新裝置原本只有 7 天壽命）
    if (action === "authorize" && r.dev) {
      const { stripAdminFields } = await import("./lib.js");
      await env.CONFIG_KV.put(DEVICE_PREFIX + id, JSON.stringify(stripAdminFields(r.dev)));
    }
  } catch (err) {
    return respond(request, false, SAVE_FAIL);
  }
  if (action === "assist") return respond(request, true, say, { until: adm.assistUntil });
  await appendAudit(env, request, summary);
  return respond(request, true, say, { refresh: ["authorize", "deauthorize", "block", "unblock"].includes(action) ? refresh.concat("auth", "codes") : refresh });
}

/* ================================================================
 *  POST /admin/codes — 啟動碼管理
 * ================================================================ */

export async function handleAdminCodes(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;

  const form = await readForm(request);
  if (!form) return respond(request, false, "表單解析失敗");

  const action = str(form, "action");
  const note = str(form, "note").slice(0, 60);
  let days = parseIntOr(form.get("days"), 0);
  if (days < 0) days = 0;
  const iso = nowIso();
  const refresh = ["codes", "overview"];

  if (action === "gen_single" || action === "gen_batch") {
    const config = await loadConfig(env);
    const digits = config.codeDigits || 8;
    let count = action === "gen_batch" ? parseIntOr(form.get("count"), 1) : 1;
    count = Math.max(1, Math.min(count, 200));

    const created = [];
    for (let i = 0; i < count; i++) {
      let code = "";
      for (let tries = 0; tries < 6; tries++) {
        const c = genCodeString(digits);
        let exists = null;
        try {
          exists = await env.CONFIG_KV.get(CODE_PREFIX + c);
        } catch (_) {}
        if (!exists) { code = c; break; }
      }
      if (!code) continue;
      const rec = { code, status: "unused", device: null, note, days, createdAt: iso, usedAt: "", expireAt: "" };
      try {
        await env.CONFIG_KV.put(CODE_PREFIX + code, JSON.stringify(rec));
        created.push(code);
      } catch (_) {}
    }
    if (created.length) await appendAudit(env, request, `產生 ${created.length} 組啟動碼（${days > 0 ? days + " 天" : "永久"}${note ? "，" + note : ""}）`);
    if (wantsJson(request)) {
      return jsonResponse({
        ok: created.length > 0,
        message: created.length ? `已產生 ${created.length} 組啟動碼（${days > 0 ? days + " 天" : "永久"}）` : "產生失敗，請重試",
        codes: created,
        days,
        note,
        refresh,
      });
    }
    return renderCodesResultPage(created, days, note);
  }

  if (action === "delete_unused_all") {
    const codes = await loadCodes(env);
    let n = 0;
    for (const c of codes) {
      if (c && c.status === "unused" && c.code) {
        try {
          await env.CONFIG_KV.delete(CODE_PREFIX + c.code);
          n++;
        } catch (_) {}
      }
    }
    await appendAudit(env, request, `刪除 ${n} 組未使用啟動碼`);
    return respond(request, true, `已刪除 ${n} 組未使用的啟動碼`, { refresh });
  }

  const code = str(form, "code");
  if (!code) return respond(request, false, "缺少啟動碼");
  const key = CODE_PREFIX + code;

  if (action === "delete") {
    try {
      await env.CONFIG_KV.delete(key);
    } catch (_) {
      return respond(request, false, "刪除失敗");
    }
    await appendAudit(env, request, `刪除啟動碼 ${code}`);
    return respond(request, true, `已刪除啟動碼 ${code}`, { refresh });
  }

  if (action === "revoke") {
    let rec = null;
    try {
      rec = await env.CONFIG_KV.get(key, { type: "json" });
    } catch (_) {}
    if (!rec) return respond(request, false, `找不到啟動碼 ${code}`);
    rec.status = "revoked";
    if (rec.device) {
      try {
        const { adm } = await loadDevice(env, rec.device);
        if (adm) {
          adm.authorized = false;
          adm.expireAt = "";
          await saveDeviceAdmin(env, rec.device, adm);
        }
      } catch (_) {}
    }
    try {
      await env.CONFIG_KV.put(key, JSON.stringify(rec));
    } catch (_) {
      return respond(request, false, "撤銷失敗");
    }
    await appendAudit(env, request, `撤銷啟動碼 ${code}${rec.device ? "（停用裝置 " + rec.device + "）" : ""}`);
    return respond(request, true, `已撤銷啟動碼 ${code}${rec.device ? "，綁定的電視也停用了" : ""}`, {
      refresh: ["codes", "devices", "overview"],
    });
  }

  return respond(request, false, `未知動作：${action}`);
}

/* ================================================================
 *  POST /admin/upload — 聯絡 QR 圖
 * ================================================================ */

export async function handleAdminUpload(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;

  const form = await readForm(request);
  if (!form) return respond(request, false, "上傳解析失敗");
  const action = str(form, "action");
  const config = await loadConfig(env);
  const refresh = ["notice", "overview", "system"];

  if (action === "remove") {
    try {
      await env.CONFIG_KV.delete(QR_ASSET_KEY);
    } catch (_) {}
    config.version = (config.version || 0) + 1;
    config.contactQrVer = 0;
    config.updatedAt = nowIso();
    try {
      await saveConfig(env, config);
    } catch (_) {}
    await appendAudit(env, request, "移除聯絡 QR 圖");
    return respond(request, true, "已移除聯絡 QR 圖", { refresh, version: config.version }, config);
  }

  // 匯入設定 JSON（由「系統」分頁匯出的檔案）：只接受已知欄位，其餘忽略；舊設定會進版本歷史可還原
  if (action === "import_config") {
    const file = form.get("file");
    if (!file || typeof file === "string" || typeof file.text !== "function") return respond(request, false, "請選擇匯出的設定 JSON 檔", null, config);
    let obj = null;
    try {
      const text = await file.text();
      if (text.length > 200000) throw new Error("too large");
      obj = JSON.parse(text);
    } catch (_) {
      return respond(request, false, "檔案不是有效的設定 JSON", null, config);
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return respond(request, false, "檔案內容不是設定物件", null, config);
    const imported = { ...config };
    const applied = [];
    for (const k of Object.keys(DEFAULT_CONFIG)) {
      if (k === "version" || k === "updatedAt" || k === "contactQrVer") continue;
      if (!(k in obj)) continue;
      const want = typeof DEFAULT_CONFIG[k];
      let v = obj[k];
      if (k === "reminders") v = cleanReminders(v);
      else if (want === "boolean") v = v === true || v === "true" || v === "on";
      else if (want === "number") { v = parseIntOr(v, DEFAULT_CONFIG[k]); }
      else v = String(v == null ? "" : v);
      // 家用代理金鑰：格式對才換（搬家沿用舊金鑰，家用代理不必重設）；不對就維持目前的
      if (k === "homeProxyKey" && !isValidHomeKey(v)) continue;
      if (k === "homeProxyRole" && v !== "primary") v = "backup";
      if (k === "backupSubscriptionUrl") v = v.trim();
      if (JSON.stringify(v) !== JSON.stringify(config[k])) applied.push(configLabel(k));
      imported[k] = v;
    }
    if (imported.subscriptionUrl && !/^https?:\/\//i.test(imported.subscriptionUrl)) return respond(request, false, "匯入的訂閱網址格式不正確", null, config);
    if (imported.backupSubscriptionUrl && (!/^https?:\/\//i.test(imported.backupSubscriptionUrl) || imported.backupSubscriptionUrl.length > 2000)) {
      return respond(request, false, "匯入的備援訂閱網址格式不正確", null, config);
    }
    if (!isValidFontScale(imported.fontScale)) imported.fontScale = "auto";
    if (imported.tgBotToken && !isValidTgToken(imported.tgBotToken)) imported.tgBotToken = "";
    imported.version = (config.version || 0) + 1;
    imported.updatedAt = nowIso();
    try {
      await pushConfigHistory(env, config);
      await saveConfig(env, imported);
    } catch (_) {
      return respond(request, false, SAVE_FAIL, null, config);
    }
    await appendAudit(env, request, `匯入設定（v${imported.version}，${applied.length ? "變更：" + applied.join("、") : "無變更"}）`);
    return respond(request, true, `已匯入設定（v${imported.version}）${applied.length ? "，變更：" + applied.join("、") : "，內容與目前相同"}`, {
      refresh: ["overview", "source", "home", "notice", "system", "auth", "alerts"], version: imported.version,
    }, imported);
  }

  const file = form.get("file");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
    return respond(request, false, "請選擇要上傳的圖檔", null, config);
  }
  let buf;
  try {
    buf = await file.arrayBuffer();
  } catch (_) {
    return respond(request, false, "讀取圖檔失敗", null, config);
  }
  if (buf.byteLength > 2 * 1024 * 1024) return respond(request, false, "圖檔太大，請小於 2MB", null, config);
  // 只認檔頭（magic bytes），不信瀏覽器報的 MIME：SVG 之類可夾帶 script 的一律拒收
  const ct = sniffImageType(new Uint8Array(buf.slice(0, 16)));
  if (!ct) return respond(request, false, "只接受 PNG / JPG / GIF / WebP 圖片檔", null, config);
  try {
    await env.CONFIG_KV.put(QR_ASSET_KEY, buf, { metadata: { ct } });
  } catch (_) {
    return respond(request, false, "圖檔儲存失敗，請稍後再試", null, config);
  }
  config.version = (config.version || 0) + 1;
  config.contactQrVer = (config.contactQrVer || 0) + 1;
  config.updatedAt = nowIso();
  try {
    await saveConfig(env, config);
  } catch (_) {}
  await appendAudit(env, request, "上傳聯絡 QR 圖");
  return respond(request, true, "QR 圖換好了，電視很快就會看到", { refresh, version: config.version }, config);
}

/** 由檔頭判斷圖片類型；不是 PNG / JPEG / GIF / WebP 回 null */
function sniffImageType(b) {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/* ================================================================
 *  POST /admin/system — 系統動作
 * ================================================================ */

export async function handleAdminSystem(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  const form = await readForm(request);
  if (!form) return respond(request, false, "表單解析失敗");
  const action = str(form, "action");

  if (action === "ota_refresh") {
    try {
      await env.CONFIG_KV.delete(OTA_CACHE_KEY);
    } catch (_) {}
    const rel = env.GITHUB_TOKEN ? await getLatestRelease(env, true) : null;
    if (!env.GITHUB_TOKEN) return respond(request, false, "尚未設定 GITHUB_TOKEN，無法查詢 Release");
    if (!rel) return respond(request, false, "向 GitHub 查詢失敗（token 權限或網路）");
    return respond(request, true, `已重新讀取：最新版 ${rel.name}（${Math.round((rel.size || 0) / 1024 / 1024 * 10) / 10} MB）`, {
      refresh: ["system", "overview"],
    });
  }

  if (action === "clear_notice" || action === "clear_marquee") {
    const config = await loadConfig(env);
    if (action === "clear_notice") { config.notice = ""; config.noticeUntil = ""; }
    else { config.marquee = ""; config.marqueeUntil = ""; }
    config.version = (config.version || 0) + 1;
    config.updatedAt = nowIso();
    try {
      await saveConfig(env, config);
    } catch (_) {
      return respond(request, false, SAVE_FAIL);
    }
    await appendAudit(env, request, action === "clear_notice" ? "撤下公告" : "停止跑馬燈");
    return respond(request, true, action === "clear_notice" ? "已撤下公告" : "已停止跑馬燈", {
      refresh: ["notice", "overview"], version: config.version,
    }, config);
  }

  if (action === "force_refresh_off") {
    const config = await loadConfig(env);
    config.forceRefresh = false;
    config.version = (config.version || 0) + 1;
    config.updatedAt = nowIso();
    try {
      await saveConfig(env, config);
    } catch (_) {
      return respond(request, false, SAVE_FAIL);
    }
    await appendAudit(env, request, "關閉強制刷新旗標");
    return respond(request, true, "已關閉強制刷新旗標", { refresh: ["system", "overview"], version: config.version }, config);
  }

  // 還原某一份歷史設定（idx = 歷史列表索引，0 = 最近一份）
  if (action === "restore_config") {
    const current = await loadConfig(env);
    const hist = await loadConfigHistory(env);
    const idx = parseIntOr(form.get("idx"), -1);
    const snap = hist[idx];
    if (!snap) return respond(request, false, "找不到這份歷史設定（可能已被新的擠掉）", null, current);
    const restored = { ...DEFAULT_CONFIG, ...snap, version: (current.version || 0) + 1, updatedAt: nowIso() };
    // QR 圖本體沒有版本化，維持目前的；家用代理金鑰是憑證不是設定，還原舊版也不換（否則家用代理會突然登記失敗）
    restored.contactQrVer = current.contactQrVer;
    restored.homeProxyKey = current.homeProxyKey;
    restored.reminders = current.reminders;   // 提醒平常就不進歷史，還原別的設定不該讓家人的吃藥提醒消失或復活
    const changed = diffConfigKeys(current, restored).map(configLabel);
    try {
      await pushConfigHistory(env, current);
      await saveConfig(env, restored);
    } catch (_) {
      return respond(request, false, SAVE_FAIL, null, current);
    }
    await appendAudit(env, request, `還原設定 v${snap.version || "?"} → v${restored.version}（${changed.length ? changed.join("、") : "無變更"}）`);
    return respond(request, true, `已還原成 v${snap.version || "?"} 的內容（新版本 v${restored.version}）${changed.length ? "，變更：" + changed.join("、") : ""}`, {
      refresh: ["overview", "source", "home", "notice", "system", "auth", "alerts"], version: restored.version,
    }, restored);
  }

  if (action === "regen_home_key") {
    // 金鑰只有家用代理用、盒子看不到：只換這一欄，不升版本、不進歷史（免得盒子以為設定變了而重載）
    const current = await loadConfig(env);
    const updated = { ...current, homeProxyKey: genHomeKey() };
    try {
      await saveConfig(env, updated);
    } catch (_) {
      return respond(request, false, SAVE_FAIL, null, current);
    }
    await appendAudit(env, request, current.homeProxyKey ? "重新產生家用備援金鑰（舊金鑰立即失效）" : "產生家用備援金鑰");
    return respond(request, true, current.homeProxyKey ? "已重新產生家用備援金鑰：帶舊金鑰登記的家用代理要換成新金鑰（免金鑰登記的不受影響）" : "已產生家用備援金鑰", {
      refresh: ["home"],
    }, updated);
  }

  if (action === "clear_audit") {
    try {
      await env.CONFIG_KV.delete("audit");
    } catch (_) {}
    await appendAudit(env, request, "清除操作紀錄");
    return respond(request, true, "已清除操作紀錄", { refresh: ["system"] });
  }

  return respond(request, false, `未知動作：${action}`);
}

/* ================================================================
 *  POST /admin/alerts — 警示：測試發送 / 立即檢查 / 清除警示紀錄
 * ================================================================ */

export async function handleAdminAlerts(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  const form = await readForm(request);
  if (!form) return respond(request, false, "表單解析失敗");
  const action = str(form, "action");
  const config = await loadConfig(env);

  if (action === "test") {
    // 允許用表單裡剛填、尚未儲存的值測試
    const tok = str(form, "tgBotToken") || config.tgBotToken;
    const chat = str(form, "tgChatId") || config.tgChatId;
    const r = await sendTelegram({ tgBotToken: tok, tgChatId: chat },
      `✅ <b>偉電視管理中心</b> 測試訊息\n收到這則表示 Telegram 通知已接好。\n${formatTaipeiFull(nowIso())}`);
    if (!r.ok) return respond(request, false, `Telegram 發送失敗：${r.error}`);
    await appendAudit(env, request, "發送 Telegram 測試訊息");
    return respond(request, true, "測試訊息已送出，請看 Telegram");
  }

  if (action === "run") {
    const r = await runMonitorTick(env, Date.now(), { force: true });
    const T = { ok: "正常", bad: "異常", stale: "沒回報", none: "無看門狗資料", off: "未設定" };
    const stateTxt = (T[r.state] || r.state) + (r.bstate && r.bstate !== "off" ? "；備援線路 " + (T[r.bstate] || r.bstate) : "");
    await appendAudit(env, request, `手動執行監控（直播源 ${stateTxt}，${r.events.length} 則事件）`);
    return respond(request, true, `已檢查：直播源 ${stateTxt}${r.events.length ? "，產生 " + r.events.length + " 則通知" : "，沒有新事件"}`, { refresh: ["alerts", "overview"] });
  }

  if (action === "clear_log") {
    const st = await loadMonState(env);
    st.log = [];
    try {
      await saveMonState(env, st);
    } catch (_) {
      return respond(request, false, SAVE_FAIL);
    }
    await appendAudit(env, request, "清除警示紀錄");
    return respond(request, true, "已清除警示紀錄", { refresh: ["alerts"] });
  }

  return respond(request, false, `未知動作：${action}`);
}

/* ================================================================
 *  GET /admin/export?what=codes|devices|config — CSV / JSON 匯出
 * ================================================================ */

export async function handleAdminExport(request, env) {
  const blocked = await guard(request, env);
  if (blocked) return blocked;
  const what = new URL(request.url).searchParams.get("what") || "codes";
  const stamp = new Date().toISOString().slice(0, 10);
  if (what === "config") {
    const config = await loadConfig(env);
    // 含直播源 token 與 Telegram token：檔名標 SECRET 提醒妥善保管
    return new Response(JSON.stringify(config, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="weitv-config-SECRET-v${config.version}-${stamp}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const q = csvCell;
  let rows = [];
  let name = "";
  if (what === "devices") {
    const devices = await loadDevices(env);
    name = "weitv-devices";
    rows.push(["編號", "暱稱", "機型", "版本", "授權", "到期", "封鎖", "最後上線", "首次上線", "IP", "正在觀看", "近10分鐘卡頓次數", "卡頓秒數", "換台秒數", "下載kbps"]);
    for (const d of devices) {
      rows.push([
        d.id, d.nick || "", d.m || "", d.v || "", d.authorized ? "是" : "否",
        d.expireAt ? formatTaipeiFull(d.expireAt) : (d.authorized ? "永久" : ""),
        d.blocked ? "是" : "否", formatTaipeiFull(d.lastSeen), formatTaipeiFull(d.firstSeen), d.ip || "", d.now || "",
        typeof d.rb === "number" ? d.rb : "", typeof d.rs === "number" ? Math.round(d.rs / 100) / 10 : "",
        typeof d.zt === "number" ? Math.round(d.zt / 100) / 10 : "", typeof d.bw === "number" ? d.bw : "",
      ]);
    }
  } else {
    const codes = await loadCodes(env);
    name = "weitv-codes";
    rows.push(["啟動碼", "狀態", "天數", "到期", "綁定裝置", "備註", "建立時間", "使用時間"]);
    for (const c of codes) {
      rows.push([
        c.code, c.status === "used" ? "已啟用" : c.status === "revoked" ? "已撤銷" : "未使用",
        c.days > 0 ? c.days : "永久", c.expireAt ? formatTaipeiFull(c.expireAt) : "", c.device || "", c.note || "",
        formatTaipeiFull(c.createdAt), c.usedAt ? formatTaipeiFull(c.usedAt) : "",
      ]);
    }
  }
  const csv = "﻿" + rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

// 供 ui.js 以外的模組需要時使用
export { escapeHtml };
