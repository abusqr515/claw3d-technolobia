// D-13: the woff2 files are committed, but a checkout that lost them (or a fresh
// environment) fails `next build` with "Font file not found". This rebuilds any
// missing font from fonts.b64.json so the build never depends on binary uploads.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "app", "fonts");
const index = join(dir, "fonts.b64.json");

try {
  if (!existsSync(index)) process.exit(0);
  const map = JSON.parse(readFileSync(index, "utf8"));
  let made = 0;
  for (const [name, b64] of Object.entries(map)) {
    const target = join(dir, name);
    if (existsSync(target)) continue;
    writeFileSync(target, Buffer.from(b64, "base64"));
    made += 1;
  }
  if (made > 0) console.log(`ensure-fonts: restored ${made} font file(s) from fonts.b64.json`);
} catch (err) {
  // never fail the build over this: the committed woff2 files are the normal path
  console.warn(`ensure-fonts: skipped (${err && err.message ? err.message : err})`);
}
