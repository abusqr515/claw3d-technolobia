// The webfonts live in the repository as base64 so they can be committed through
// tooling that only carries text. They are decoded into real .woff2 files before
// `next build` runs, which is what next/font/local needs.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fontDir = join(here, "..", "src", "app", "fonts");
const manifest = join(fontDir, "fonts.b64.json");

if (!existsSync(manifest)) {
  console.log("[fonts] no manifest, nothing to decode");
  process.exit(0);
}

const entries = JSON.parse(readFileSync(manifest, "utf8"));
let written = 0;
for (const [name, b64] of Object.entries(entries)) {
  const target = join(fontDir, name);
  if (existsSync(target)) continue;
  writeFileSync(target, Buffer.from(b64, "base64"));
  written += 1;
}
console.log(`[fonts] decoded ${written} file(s) into ${fontDir}`);
