/**
 * 偉電視（WeiTV）品牌元件：七色彩條、W 標誌、圖示
 * ----------------------------------------------------------------
 * 七條色帶＝電視的彩條檢驗圖，順序固定：白 黃 青 綠 洋紅 紅 藍。
 * 管理中心 7 個分頁各佔一條；頻道 7 大類也各佔一條（catalog.js 的 barOf）。
 */

export const BARS = ["#F2EFE6", "#FFC917", "#14D9E6", "#2FE07A", "#FF3FA4", "#FF4B3A", "#3D6BFF"];
const OFFSET = [0, 1, 2, 1, 2, 1, 0];

/** W 標誌：七條等長色帶上下錯落。cls 供 CSS 定大小；每一條帶 --i，可做依序動畫 */
export function wMark(cls) {
  const bars = BARS.map((c, i) => `<rect style="--i:${i}" x="${i * 12}" y="${OFFSET[i] * 22}" width="12" height="46" fill="${c}"/>`).join("");
  return `<svg class="wm${cls ? " " + cls : ""}" viewBox="0 0 84 90" shape-rendering="crispEdges" aria-hidden="true">${bars}</svg>`;
}

/** App 圖示（SVG 版；PNG 版由 scripts/brand.py 產生） */
export function iconSvg() {
  const bars = BARS.map((c, i) => `<rect x="${i * 12}" y="${OFFSET[i] * 22}" width="12" height="46" fill="${c}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#0A0A0C"/><svg x="25" y="22" width="78" height="84" viewBox="0 0 84 90" shape-rendering="crispEdges">${bars}</svg></svg>`;
}

const paths = {
  overview: "M3 4h8v7H3zM13 4h8v4h-8zM13 10h8v10h-8zM3 13h8v7H3z",
  devices: "M3 5h18v12H3zM8 21h8",
  source: "M12 13v8M8 21h8M12 9.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3M8.2 14.8a5.4 5.4 0 0 1 0-7.6M15.8 7.2a5.4 5.4 0 0 1 0 7.6M5.4 17.6a9.4 9.4 0 0 1 0-13.2M18.6 4.4a9.4 9.4 0 0 1 0 13.2",
  auth: "M8 11a4 4 0 1 0 0-8a4 4 0 1 0 0 8M11 10l9 9M16 15l3-3M19 18l2-2",
  notice: "M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5",
  alerts: "M12 3l10 18H2zM12 10v5M12 18v.5",
  system: "M4 7h9M17 7h3M4 17h3M11 17h9M13 4h4v6h-4zM7 14h4v6H7z",
  refresh: "M20 5v5h-5M4 19v-5h5M19 10a7.5 7.5 0 0 0-13-3M5 14a7.5 7.5 0 0 0 13 3",
  exit: "M14 4H5v16h9M10 12h11M17 8l4 4l-4 4",
  zap: "M4 6h16v10H4zM9 20h6M10 9l4 2l-4 2z",
  chat: "M4 5h16v11H10l-5 4v-4H4z",
  remind: "M12 6a7 7 0 1 0 0 14a7 7 0 1 0 0-14M12 9v4l3 2M4 5l3-2M20 5l-3-2",
  life: "M2 13h5l2-7l4 13l3-9l1.5 3H22",
  fix: "M13 2L5 14h6l-1 8l8-12h-6z",
  tune: "M4 7h9M17 7h3M4 17h3M11 17h9M13 4h4v6h-4zM7 14h4v6H7z",
  shield: "M12 3l8 3v6c0 5-4 8-8 9c-4-1-8-4-8-9V6z",
  info: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v6M12 7v.5",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",
  home: "M3 11l9-7l9 7M6 9v11h12V9",
  copy: "M8 8h12v13H8zM4 16V3h12",
  send: "M3 11l18-8l-7 18l-3-8z",
  down: "M12 3v12M7 11l5 5l5-5M4 21h16",
  up: "M12 16V4M7 8l5-5l5 5M4 21h16",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L21 21",
  close: "M5 5l14 14M19 5L5 19",
  back: "M15 4l-8 8l8 8",
  next: "M9 4l8 8l-8 8",
  check: "M4 12l5 6L20 6",
  eye: "M2 12c3-5 6.500-7 10-7s7 2 10 7c-3 5-6.500 7-10 7s-7-2-10-7M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6",
  key: "M8 11a4 4 0 1 0 0-8a4 4 0 1 0 0 8M11 10l9 9M16 15l3-3",
  clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l4 2",
  plus: "M12 4v16M4 12h16",
  pause: "M8 5v14M16 5v14",
  play: "M7 4l12 8l-12 8z",
  box: "M3 7l9-4l9 4v10l-9 4l-9-4zM3 7l9 4l9-4M12 11v10",
};

/** 管理頁圖示很多：形狀只在頁首定義一次（iconSprite），用的地方只引用，整頁小三分之一、也省運算 */
export function iconSprite() {
  return `<svg hidden aria-hidden="true">${Object.entries(paths).map(([k, d]) => `<symbol id="i-${k}" viewBox="0 0 24 24"><path d="${d}"/></symbol>`).join("")}</svg>`;
}
export function iconRef(name) {
  return `<svg class="ic" aria-hidden="true"><use href="#i-${paths[name] ? name : "info"}"/></svg>`;
}

/** 單頁（登入、結果頁）用：形狀直接寫在裡面 */
export function icon(name, cls) {
  return `<svg class="ic${cls ? " " + cls : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="miter" stroke-linecap="square" aria-hidden="true"><path d="${paths[name] || paths.info}"/></svg>`;
}
