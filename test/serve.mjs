/**
 * 本機預覽伺服器（不需 wrangler）：node test/serve.mjs [port] [password] [subscriptionUrl]
 * 用 MockKV 跑 Worker（靜態檔直接讀 public/），供瀏覽器截圖與模擬器 App 連線測試。
 * 環境變數 DEMO=empty 不放示範裝置；DEMO=many 放很多台；DEMO=trouble 放各種異常狀態。
 * 例：node test/serve.mjs 8787 test "http://85.237.207.56:5050/channel?type=m3u&token=..."
 */
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/index.js";
import { MockKV } from "./mockkv.mjs";

const port = parseInt(process.argv[2] || "8787", 10);
const password = process.argv[3] || "test";
const subscriptionUrl = process.argv[4] || "";

const seed = {};
if (subscriptionUrl) {
  seed.config = {
    version: 3,
    subscriptionUrl,
    pollIntervalMinutes: 180,
    forceRefresh: false,
    autostart: true,
    notice: "歡迎使用偉電視，有問題請聯絡家人",
    requireActivation: false,
    fontScale: "auto",
    showClock: true,
    otaEnabled: false,
    updatedAt: new Date().toISOString(),
  };
  // 一些示範裝置，讓管理頁有東西看
  const now = Date.now();
  seed["dev:tv-a1b2c3d4"] = { id: "tv-a1b2c3d4", nick: "客廳電視", m: "MiBOX4", v: "1.0.0.29", ip: "218.166.1.2", firstSeen: new Date(now - 30 * 86400000).toISOString(), lastSeen: new Date(now - 60000).toISOString(), lastWrite: new Date(now - 60000).toISOString(), count: 412, blocked: false, msg: "", msgLevel: "info", authorized: true, expireAt: "", lastOk: true, lastCount: 119, lastResultAt: new Date(now - 3600000).toISOString(), now: "民視新聞台", nowAt: new Date(now - 120000).toISOString(), fs: "large", ln: 1, lnAt: new Date(now - 20 * 60000).toISOString(), pe: 0, rb: 0, rs: 0, rbAt: new Date(now - 60000).toISOString(), zt: 850, bf: 17, bw: 46000 };
  // 新版 App（1.0.0.29+）會回報流暢度：這台偶爾卡一下
  seed["dev:tv-5566aabb"] = { id: "tv-5566aabb", nick: "二樓房間", m: "MiBOX S", v: "1.0.0.29", ip: "218.166.1.2", firstSeen: new Date(now - 12 * 86400000).toISOString(), lastSeen: new Date(now - 40000).toISOString(), lastWrite: new Date(now - 40000).toISOString(), count: 96, blocked: false, msg: "", msgLevel: "info", authorized: true, expireAt: "", lastOk: true, lastCount: 110, lastResultAt: new Date(now - 1800000).toISOString(), now: "TVBS新聞台", nowAt: new Date(now - 300000).toISOString(), fs: "normal", ln: 0, pe: 0, rb: 1, rs: 900, rbAt: new Date(now - 40000).toISOString(), zt: 1200, bf: 14, bw: 21000 };
  seed["dev:tv-9f8e7d6c"] = { id: "tv-9f8e7d6c", nick: "阿嬤房", m: "Q-BOX", v: "1.0.0.21", ip: "1.160.2.3", firstSeen: new Date(now - 60 * 86400000).toISOString(), lastSeen: new Date(now - 5 * 3600000).toISOString(), count: 1290, blocked: false, msg: "記得吃藥", msgLevel: "warn", authorized: true, expireAt: new Date(now + 20 * 86400000).toISOString(), lastOk: true, lastCount: 118, lastResultAt: new Date(now - 5 * 3600000).toISOString(), cmd: { id: "cabc", type: "tune", arg: "12", at: new Date(now - 60000).toISOString() } };
  seed["dev:tv-00aa11bb"] = { id: "tv-00aa11bb", nick: "", m: "X96mini", v: "1.0.0.24", ip: "36.230.1.1", firstSeen: new Date(now - 3 * 86400000).toISOString(), lastSeen: new Date(now - 3 * 86400000).toISOString(), count: 7, blocked: true, msg: "", msgLevel: "info", authorized: false, expireAt: "" };
  seed["code:48213957"] = { code: "48213957", status: "unused", device: null, note: "王先生", days: 0, createdAt: new Date(now - 86400000).toISOString(), usedAt: "", expireAt: "" };
  seed["code:90817263"] = { code: "90817263", status: "used", device: "tv-9f8e7d6c", note: "阿嬤房", days: 30, createdAt: new Date(now - 10 * 86400000).toISOString(), usedAt: new Date(now - 9 * 86400000).toISOString(), expireAt: new Date(now + 20 * 86400000).toISOString() };
  // 監控歷史（24 小時；中間一段異常）與警示紀錄，讓總覽 / 警示分頁有東西看
  const hist = [];
  for (let t = now - 24 * 3600000; t <= now; t += 15 * 60000) {
    const ago = now - t;
    const code = ago < 7 * 3600000 && ago > 6.25 * 3600000 ? 0 : ago < 13 * 3600000 && ago > 12.5 * 3600000 ? 2 : 1;
    hist.push([t, code]);
  }
  seed["mon:state"] = {
    v: 1, lastTick: now - 120000, lastWrite: now - 120000,
    src: { state: "ok", since: now - 6 * 3600000, downSince: 0, alerted: false, ip: "185.213.82.16", reason: "", fails: 0, lastAction: "hop_api_blocked" },
    dev: {}, hist,
    log: [
      { at: new Date(now - 6.2 * 3600000).toISOString(), kind: "src_up", text: "🟢 直播源已恢復\n中斷約 42 分鐘 · 出口 IP 185.213.82.16 · 處置：更換出口節點（API 被封）", status: "sent" },
      { at: new Date(now - 6.9 * 3600000).toISOString(), kind: "src_down", text: "🔴 直播源異常（已 10 分鐘）\n原因：4gtv 封鎖了目前出口 IP（API 400）\n連續失敗 3 次 · 出口 IP 187.15.121.112\n看門狗會自動清快取 / 更換出口節點。", status: "sent" },
      { at: new Date(now - 12.6 * 3600000).toISOString(), kind: "src_stale", text: "⚠️ 直播源伺服器沒回報\n看門狗已 20 分鐘沒更新狀態", status: "muted" },
    ],
  };
  seed["audit"] = [
    { at: new Date(now - 3600000).toISOString(), ip: "1.160.2.3", what: "儲存直播源（v3）：" + subscriptionUrl.slice(0, 60) },
    { at: new Date(now - 2 * 86400000).toISOString(), ip: "1.160.2.3", what: "已對 阿嬤房（tv-9f8e7d6c）傳話" },
  ];
  seed["cfghist"] = [{ ...seed.config, version: 2, subscriptionUrl: "http://old.example:5050/channel?type=m3u&token=OLD", updatedAt: new Date(now - 2 * 86400000).toISOString() }];
  // 家用備援：跟「客廳電視」同一個家（同一個公網 IP），客廳目前撐在家用代理這條備援線上
  seed["homeproxy"] = { lanUrl: "http://192.168.31.100:5050", publicIp: "218.166.1.2", version: "2.3.0", channels: 118, healthy: true, lastSeen: new Date(now - 5 * 60000).toISOString(), via: "box", boxId: "tv-a1b2c3d4" };
}
const now0 = Date.now();
const iso = (ms) => new Date(now0 - ms).toISOString();
/** 示範作息：平常 first 點左右開，每天看 hours 裡那幾個小時；skipToday = 今天還沒開 */
function rhythm(first, hours, skipToday) {
  const out = [];
  for (let i = 13; i >= (skipToday ? 1 : 0); i--) {
    if (i === 9) continue;   // 有一天沒開
    const t = new Date(now0 + 8 * 3600000 - 4 * 3600000 - i * 86400000);
    const ymd = t.toISOString().slice(0, 10).replace(/-/g, "");
    const nowHour = new Date(now0 + 8 * 3600000).getUTCHours();
    if (i === 0 && nowHour <= first) continue;   // 還沒到平常開電視的時間：今天就還沒有紀錄
    let mask = 0, n = 0;
    for (const h of hours) if (((h * 7 + i * 5) % 11) > 1 && (i > 0 || h <= nowHour)) { mask |= 1 << h; n++; }
    const m = 5 + ((i * 17) % 50);
    out.push([ymd, String(first).padStart(2, "0") + ":" + String(m).padStart(2, "0"), n * 52, mask]);
  }
  return out;
}
if (subscriptionUrl) {
  const a = seed["dev:tv-a1b2c3d4"], b = seed["dev:tv-5566aabb"], g = seed["dev:tv-9f8e7d6c"];
  Object.assign(a, { v: "1.0.0.30", now: "民視第一台", days: rhythm(7, [7, 8, 9, 12, 13, 18, 19, 20, 21]), group: "老家" });
  Object.assign(b, { v: "1.0.0.30", now: "TVBS新聞", days: rhythm(18, [18, 19, 20, 21, 22]), group: "老家" });
  Object.assign(g, { v: "1.0.0.29", now: "豬哥亮歌廳秀", care: true, days: rhythm(6, [6, 7, 8, 9, 10, 14, 15, 16, 19, 20], process.env.DEMO === "trouble"), group: "阿嬤家", rem: { r00000001: { d: new Date(now0 + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, ""), s: "08:00", o: "08:03" } } });
  seed.config.reminders = [
    { id: "r00000001", text: "吃血壓藥", hm: "08:00", days: "1234567", to: ["tv-9f8e7d6c"], on: true, nag: true },
    { id: "r00000002", text: "量血壓", hm: "20:30", days: "135", to: ["tv-9f8e7d6c"], on: true, nag: false },
    { id: "r00000003", text: "倒垃圾", hm: "18:40", days: "12456", to: [], on: false, nag: false },
  ];
  if (process.env.DEMO === "empty") for (const k of Object.keys(seed)) if (/^(dev|code|homeproxy|mon|audit|cfghist)/.test(k)) delete seed[k];
  if (process.env.DEMO === "one") for (const k of Object.keys(seed)) if (/^dev:/.test(k) && k !== "dev:tv-a1b2c3d4") delete seed[k];
  if (process.env.DEMO === "many") {
    const ch = ["民視", "中視", "華視", "三立綜合台", "東森新聞台", "MOMO親子台", "靖天電影台", "博斯運動一台", "公視戲劇", "民視旅遊台", "TVBS歡樂台", "經典卡通台"];
    for (let i = 0; i < 22; i++) seed["dev:tv-demo" + i] = { ...a, id: "tv-demo" + i, nick: i % 5 === 4 ? "" : `示範電視第 ${i + 1} 台${i % 7 === 3 ? "（名字很長很長的那一種測試用）" : ""}`, now: ch[i % ch.length], lastSeen: iso(i % 4 === 3 ? 7 * 3600000 : 30000), group: ["老家", "台北", "", "阿嬤家"][i % 4], ip: "203.0.113." + i, rb: i % 6 === 1 ? 5 : 0, rs: i % 6 === 1 ? 14000 : 0, ln: i % 8 === 2 ? 1 : 0 };
  }
  if (process.env.DEMO === "trouble") {
    Object.assign(a, { rb: 6, rs: 21000, rbAt: iso(20000), ln: 1 });
    Object.assign(b, { pe: 5, peAt: iso(30000), le: "HTTP 502", rb: 4, rs: 12000, rbAt: iso(20000) });
    Object.assign(g, { watch: true, lastSeen: iso(26 * 3600000) });
    seed.config.requireActivation = true;
    seed["dev:tv-new00001"] = { id: "tv-new00001", m: "SM-T500", v: "1.0.0.30", ip: "203.0.113.9", firstSeen: iso(600000), lastSeen: iso(40000), count: 3 };
  }
}
const env = { CONFIG_KV: new MockKV(seed), ADMIN_PASSWORD: password, STREAM_PROBE: process.env.STREAM_PROBE || "off" };
if (process.env.TICK) setTimeout(() => worker.scheduled({}, env, { waitUntil: (p) => p.catch((e) => console.error(e)) }), 50);

const PUBLIC = join(fileURLToPath(new URL(".", import.meta.url)), "..", "public");
const MIME = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : null;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    headers.set("cf-connecting-ip", req.socket.remoteAddress || "127.0.0.1");
    const url = `http://${req.headers.host || "localhost:" + port}${req.url}`;
    const path = new URL(url).pathname;
    // 跟正式環境一樣：public/ 有的檔先送，沒有才進 Worker
    if (/^\/ui\/[\w.-]+$/.test(path)) {
      const file = await readFile(join(PUBLIC, path)).catch(() => null);
      if (file) {
        res.writeHead(200, { "Content-Type": MIME[extname(path)] || "application/octet-stream", "Cache-Control": "no-store" });
        res.end(file);
        return;
      }
    }
    const init = { method: req.method, headers };
    if (body && req.method !== "GET" && req.method !== "HEAD") init.body = body;
    const request = new Request(url, init);
    const response = await worker.fetch(request, env, {});
    const out = Buffer.from(await response.arrayBuffer());
    const h = {};
    response.headers.forEach((v, k) => { h[k] = v; });
    res.writeHead(response.status, h);
    res.end(out);
    console.log(new Date().toISOString().slice(11, 19), req.method, new URL(url).pathname, response.status, out.length);
  } catch (err) {
    console.error(err);
    res.writeHead(500);
    res.end("error");
  }
});
server.listen(port, "127.0.0.1", () => {
  console.log(`WeiTV worker preview on http://localhost:${port}`);
});
