// D-14: a value written into a CHECK-guarded column has to be one the database
// allows. Read the list from allowed-values.json (generated from the database),
// scan the routes for the literals they write, and fail on anything not in it.
//   node ops/checks/check-constraint-values.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const allowed = JSON.parse(readFileSync(new URL("./allowed-values.json", import.meta.url), "utf8"));
const fields = { action: "audit_log.action", actor: "audit_log.actor", result: "audit_log.result", confidence: "research_findings.confidence" };

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".ts") || p.endsWith(".tsx")) files.push(p);
  }
};
walk("src");

const bad = [];
let checked = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  // only literals inside an audit({ ... }) call are values written to audit_log
  const calls = text.split(/\baudit\(/).slice(1);
  for (const call of calls) {
    const window = call.slice(0, 400);
    for (const key of ["action", "actor", "result"]) {
      const m = new RegExp("\\b" + key + "\\s*:\\s*[\"'\`]([a-z_]+)[\"'\`]").exec(window);
      if (!m) continue;
      const column = "audit_log." + key;
      const list = allowed[column];
      if (!list) continue;
      checked += 1;
      if (!list.includes(m[1])) bad.push(file + ": " + column + " = \"" + m[1] + "\" is not allowed (" + list.join(" | ") + ")");
    }
  }
  for (const m of text.matchAll(/confidence\s*[:=]\s*["'\`]([a-z_]+)["'\`]/g)) {
    const list = allowed["research_findings.confidence"];
    checked += 1;
    if (list && !list.includes(m[1])) bad.push(file + ": research_findings.confidence = \"" + m[1] + "\" is not allowed (" + list.join(" | ") + ")");
  }
}

if (bad.length > 0) {
  console.error("constraint check failed:\n" + bad.join("\n"));
  process.exit(1);
}
console.log("constraint check passed (" + checked + " guarded literals across " + files.length + " files)");
