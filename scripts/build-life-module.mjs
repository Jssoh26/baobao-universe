// Generates supabase/functions/_shared/xiaobaobao-life.mjs from the
// extension's life.js so the server applies exactly the same care rules.
//   node scripts/build-life-module.mjs          (write)
//   node scripts/build-life-module.mjs --check  (fail if out of date)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "extension/life.js"), "utf8");
const marker = "var XiaobaobaoLife = ";
if (!source.includes(marker)) throw new Error("extension/life.js no longer defines XiaobaobaoLife");
const output =
  "// GENERATED from extension/life.js by scripts/build-life-module.mjs. Do not edit.\n" +
  source.replace(marker, "export const XiaobaobaoLife = ");
const target = path.join(root, "supabase/functions/_shared/xiaobaobao-life.mjs");

if (process.argv.includes("--check")) {
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
  if (current !== output) {
    console.error("xiaobaobao-life.mjs is out of date: run node scripts/build-life-module.mjs");
    process.exit(1);
  }
  console.log("PASS: server care rules match extension/life.js");
} else {
  fs.writeFileSync(target, output);
  console.log("wrote", path.relative(root, target));
}
