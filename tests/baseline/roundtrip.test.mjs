// Proves the export → baseline converter is faithful: build a rich schema,
// export it with supabase/admin/export_live_schema.sql, rebuild it from the
// CSV into a fresh database, export again and compare everything except row
// counts (which are synthetic). Uses the local test Postgres.
//   node --test tests/baseline/roundtrip.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBaseline, parseCsv } from "../../scripts/baseline-from-export.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const psql = (db, args, input) => execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, ...args],
  { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const freshDb = (db) => {
  psql("postgres", ["-c", `drop database if exists ${db}`]);
  psql("postgres", ["-c", `create database ${db}`]);
  psql(db, ["-f", path.join(root, "supabase/tests/00_supabase_stubs.sql")]);
};
const exportCsv = (db) => psql(db, ["--csv", "-f", path.join(root, "supabase/admin/export_live_schema.sql")]);
const comparable = (entries) => entries
  .filter((e) => !["rows", "objects"].includes(e.kind))
  .map((e) => `${e.kind} | ${e.name} | ${e.detail}`)
  .sort();

test("schema export → baseline → export again is identical", () => {
  freshDb("baseline_src");
  psql("baseline_src", ["-f", path.join(root, "tests/baseline/converter_fixture.sql")]);
  const original = parseCsv(exportCsv("baseline_src"));
  assert.ok(original.some((e) => e.kind === "trigger" && e.name === "users.on_auth_user_created"), "sign-up trigger on auth.users exported");
  assert.ok(original.some((e) => e.kind === "function" && /handle_new_user/.test(e.name) && /raw_user_meta_data/.test(e.detail)), "function code exported");

  const sql = buildBaseline(original);
  const file = path.join(os.tmpdir(), "baseline_roundtrip.sql");
  fs.writeFileSync(file, sql);
  freshDb("baseline_copy");
  psql("baseline_copy", ["-f", file]);
  const rebuilt = parseCsv(exportCsv("baseline_copy"));

  assert.deepEqual(comparable(rebuilt), comparable(original), "tables, columns, constraints, indexes, policies, grants, triggers, functions, enums, views, buckets match");

  // Synthetic rows exist where production has rows, and none are real.
  const counts = (entries) => Object.fromEntries(entries.filter((e) => e.kind === "rows").map((e) => [e.name, Number(e.detail)]));
  const before = counts(original), after = counts(rebuilt);
  for (const [table, n] of Object.entries(before)) {
    if (n > 0 && table !== "auth.users") assert.ok(after[table] > 0, `${table} has synthetic rows`);
  }
  assert.equal(psql("baseline_copy", ["-At", "-c", "select count(*) from auth.users where email not like 'synthetic-%'"]).trim(), "0", "only synthetic users");
  assert.equal(psql("baseline_copy", ["-At", "-c", "select count(*) from public.profiles"]).trim(), psql("baseline_copy", ["-At", "-c", "select count(*) from auth.users"]).trim(),
    "the recreated sign-up trigger made a profile for every synthetic user");
});

test("the first (v1) export is refused with a clear message", () => {
  assert.throws(() => buildBaseline([{ kind: "table", name: "songs", detail: "rls=true" }]), /Re-run supabase\/admin\/export_live_schema.sql \(v2\)/);
});

test("CSV parsing handles quotes, commas and multi-line function code", () => {
  const rows = parseCsv('section,kind,name,detail\n8,function,"f(a, b)","CREATE FUNCTION f()\n AS $$ select ""x"", 1 $$"\n');
  assert.deepEqual(rows, [{ kind: "function", name: "f(a, b)", detail: 'CREATE FUNCTION f()\n AS $$ select "x", 1 $$' }]);
});
