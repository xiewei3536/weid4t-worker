/** 管理中心共用的向量圖形與頻道回報摘要。只使用已載入的心跳，不增加 KV 讀取。 */
import { escapeHtml as esc, onlineState, SMOOTH_FRESH_MS, smoothness } from "./lib.js";

const paths = {
  overview: "M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z",
  devices: "M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 21h8M12 18v3",
  source: "M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 7a6.5 6.5 0 0 0 0 10M16 7a6.5 6.5 0 0 1 0 10M5 4a10.5 10.5 0 0 0 0 16M19 4a10.5 10.5 0 0 1 0 16",
  auth: "M12 2 3 6v6c0 5 6 9 9 10 3-1 9-5 9-10V6zM8 12l3 3 5-6",
  notice: "M3 10v4l4 1 12 5V4L7 9zM7 9v6l2 6h3l-1-4M22 10v4",
  alerts: "M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zM10 20a2.5 2.5 0 0 0 4 0M12 2v1",
  system: "M3 6h5m4 0h9M3 12h11m4 0h3M3 18h4m4 0h10M8 4h4v4H8zM14 10h4v4h-4zM7 16h4v4H7z",
  clock: "M12 2a10 10 0 1 0 .01 0M12 6v6l4 2",
  quality: "M2 13h4l3-9 5 16 3-10 2 3h3",
  play: "M5 3v18l15-9z",
  refresh: "M21 4v6h-6M3 20v-6h6M20 10a8 8 0 0 0-14-4M4 14a8 8 0 0 0 14 4",
  next: "M9 5l7 7-7 7",
  fast: "M13 2 4 14h7l-1 8 10-13h-8z",
};

export function icon(name) {
  return `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

// 手繪等高線作為台標背景。與健康紀錄色條分開，避免被當成量測曲線。
export const AIR_ART = `<svg class="air-art" viewBox="0 0 600 240" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="air-color" x1="0" y1=".55" x2="1" y2=".3">
      <stop stop-color="#3693cf" stop-opacity="0"/><stop offset=".4" stop-color="#4285ff"/>
      <stop offset=".72" stop-color="#71f9f0"/><stop offset="1" stop-color="#4be9be"/>
    </linearGradient>
    <radialGradient id="air-halo"><stop stop-color="#8dffea" stop-opacity=".55"/><stop offset="1" stop-color="#0a9ecb" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse cx="436" cy="130" rx="195" ry="155" fill="url(#air-halo)" opacity=".45"/>
  <g fill="none" stroke="url(#air-color)" stroke-width=".85">
    ${Array.from({length: 24}, (_, i) => `<path opacity="${(0.72 - i * 0.024).toFixed(3)}" d="M0 ${144+i*4} C130 ${180-i*6} 186 ${24+i*8} 298 ${126+i*2} S432 ${26+i*8} 505 ${76+i*4} S590 ${150-i*3} 650 ${68-i*2}"/>`).join("")}
    ${Array.from({length: 17}, (_, i) => `<path opacity="${(0.55 - i * 0.026).toFixed(3)}" d="M50 ${122+i*6} Q150 245 284 ${168-i*3} T490 ${132+i*5} Q537 ${180+i*4} 645 ${33+i*6}"/>`).join("")}
  </g>
  <g fill="none" stroke="#affff0" transform="translate(431 109)">
    <circle r="76" stroke-opacity=".2"/><circle r="86" stroke-opacity=".45" stroke-dasharray="1 8"/>
    <circle r="59" stroke-opacity=".3" fill="#0b303f" fill-opacity=".68"/>
    <g class="air-orbit"><circle r="76" stroke-width="2" stroke-dasharray="110 368" stroke-linecap="round"/><circle cx="76" r="3" fill="white"/></g>
    <path fill="#affff0" stroke-linejoin="round" stroke-width="6" d="M-11 -19 21 0-11 19Z"/>
  </g></svg>`;

export function channelPulse(devices, now) {
  const groups = new Map();
  for (const d of devices) {
    if (!d.now || d.blocked || onlineState(d, now) !== "online") continue;
    const name = String(d.now).trim();
    if (!name) continue;
    const row = groups.get(name) || { name, total: 0, count: 0, bad: 0, warn: 0, stalls: 0, ms: 0, reserve: 0 };
    row.total++;
    const age = now - Date.parse(d.rbAt);
    if (age >= 0 && age < SMOOTH_FRESH_MS && Number.isFinite(d.rb)) {
      const level = smoothness(d, now).level;
      row.count++;
      if (level === "bad") row.bad++;
      if (level === "warn") row.warn++;
      row.stalls += d.rb;
      row.ms += d.rs || 0;
    }
    if (d.ln === 1) row.reserve++;
    groups.set(name, row);
  }
  if (!groups.size) return "";
  const rows = [...groups.values()].sort((a,b) => b.bad-a.bad || b.warn-a.warn || b.ms-a.ms || b.total-a.total);
  return `<div class="block channel-pulse">
    <div class="block-head"><span class="block-title">${icon("source")}頻道現況</span><span class="count-pill">收看中 · ${rows.length} 台</span></div>
    <div class="pulse-list">${rows.map(r => {
      const tone = r.bad ? "bad" : r.warn ? "warn" : r.count ? "ok" : "mute";
      const status = !r.count ? "待回報" : r.stalls ? `卡 ${r.stalls} 次 · ${(r.ms/1000).toFixed(1)} 秒` : "無卡頓回報";
      return `<button type="button" class="pulse-row ${tone}" data-channel="${esc(r.name)}" onclick="showViewers(this)">
        <span class="pulse-label"><i></i><b>${esc(r.name)}</b></span>
        <span class="pulse-meta">${r.count}/${r.total} 台回報${r.reserve ? " · 備援 " + r.reserve : ""}</span>
        <span class="pulse-result">${status}</span>${icon("next")}</button>`;
    }).join("")}</div>
    <div class="inline-note">按頻道查看裝置。卡頓取自裝置近 10 分鐘的紀錄，可能包含換台前的播放。</div>
  </div>`;
}
