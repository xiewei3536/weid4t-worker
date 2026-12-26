/**
 * 把 public/ui 的內容算成指紋，寫進 src/asset_v.js（網址 ?v=…）。
 * node scripts/stamp.mjs          更新
 * node scripts/stamp.mjs --check  只檢查；忘了更新就回失敗（npm test 會先跑）
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "public", "ui");
const h = createHash("sha256");
for (const f of readdirSync(dir).sort()) {
  const raw = readFileSync(join(dir, f));
  // 文字檔先統一成 LF：Windows 取出的檔可能是 CRLF，不能因此算出不同指紋
  h.update(f).update("\0").update(/\.(js|css|svg|txt)$/.test(f) ? Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n")) : raw);
}
const v = h.digest("hex").slice(0, 10);
const file = join(root, "src", "asset_v.js");
const now = (/ASSET_V = "([^"]*)"/.exec(readFileSync(file, "utf8")) || [])[1];
if (process.argv.includes("--check")) {
  if (now !== v) {
    console.error(`public/ui 改過但指紋沒更新（現在 ${now}，應為 ${v}）：請跑 npm run stamp`);
    process.exit(1);
  }
} else if (now !== v) {
  writeFileSync(file, `/** public/ui 內容的指紋（scripts/stamp.mjs 產生，勿手改）：檔案一變網址就變，瀏覽器不會拿到舊的 */\nexport const ASSET_V = "${v}";\n`);
  console.log("asset_v:", v);
}
