// What the diary stopgap does to the CURRENT live site: serves the original
// site exactly as on `main` (commit cbc0cb1) against a production-shaped local
// database, as an anonymous visitor, before the stopgap, after it, and after
// rolling it back.
//   bash supabase/tests/prod/stopgap.sh && node tests/web/stopgap-current-site.mjs
import { createRequire } from "node:module";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";
import { createRealBackend } from "./real-backend.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || os.tmpdir();
const LIVE_COMMIT = process.env.LIVE_COMMIT || "cbc0cb1";
const db = process.env.TEST_DB || "stopgap_site";
const sql = (file) => execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-f", path.join(repo, file)], { stdio: "pipe" });

if (!fs.existsSync(path.join(repo, "supabase/tests/local/prod.export.csv"))) {
  console.log("SKIP: no production schema export (see docs/STAGING-RUNBOOK.md, step 1).");
  process.exit(0);
}

// Fresh production-shaped database without migrations: today's production.
execSync(`node scripts/baseline-from-export.mjs supabase/tests/local/prod.export.csv > supabase/tests/local/prod_baseline.sql`, { cwd: repo });
execSync("bash supabase/tests/run.sh", { cwd: repo, stdio: "pipe",
  env: { ...process.env, TEST_DB: db, BASELINE: "supabase/tests/local/prod_baseline.sql", MIGRATIONS: "none", SQL_TESTS: "none" } });

// The live site's files, exactly as committed on main.
const site = fs.mkdtempSync(path.join(os.tmpdir(), "live-site-"));
execSync(`git archive ${LIVE_COMMIT} | tar -x -C ${site}`, { cwd: repo });
fs.mkdirSync(path.join(site, "tests/web"), { recursive: true });
fs.copyFileSync(path.join(repo, "tests/web/mock-supabase.js"), path.join(site, "tests/web/mock-supabase.js"));

process.env.TEST_DB = db;
const h = createHarness();
const backend = createRealBackend(h, site);

async function visit(browser, base, label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await backend.wire(context, null);
  await context.addInitScript(() => {
    localStorage.setItem("mockdb", JSON.stringify({ ...JSON.parse(localStorage.getItem("mockdb")), session: null }));
    window.__anonQueries = true; // the original site has no sign-in: every query is anonymous
  });
  const page = await context.newPage();
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await page.goto(base);
  await page.waitForFunction(() => document.querySelectorAll("#videoGrid .video-card, #videoGrid .loading-text").length > 0
    && !/Loading videos/.test(document.getElementById("videoGrid").textContent));
  await page.waitForTimeout(300);
  const state = await page.evaluate(() => ({
    songs: document.querySelectorAll("#songButtons button").length,
    memories: document.querySelectorAll("#scrapbook .note").length,
    videos: document.querySelectorAll("#videoGrid .video-card").length,
    calendarDays: document.querySelectorAll("#diaryCalendar .calendar-day").length,
    diaryDots: document.querySelectorAll("#diaryCalendar .has-entry").length,
  }));
  await page.evaluate(() => goTo(2));
  await page.screenshot({ path: path.join(shots, `stopgap-${label}.png`) });
  return { page, context, dialogs, state };
}

let browser;
try {
  const base = await backend.listen();
  browser = await chromium.launch();

  // Before: today's site works for anyone.
  const before = await visit(browser, base, "before");
  assert.deepEqual(before.dialogs, []);
  assert.deepEqual(before.state, { songs: 21, memories: 2, videos: 2, calendarDays: 42, diaryDots: before.state.diaryDots });
  await before.context.close();

  // After the stopgap.
  sql("supabase/admin/stopgap_diary_lockdown.sql");
  const after = await visit(browser, base, "after");
  assert.deepEqual(after.dialogs, ["permission denied for table diary_entries"], "one pop-up on every visit");
  assert.equal(after.state.calendarDays, 0, "the Diary page's calendar is not drawn");
  assert.equal(after.state.songs, 21, "Songs still work");
  assert.equal(after.state.memories, 2, "Memory Wall still works");
  assert.equal(after.state.videos, 2, "Monthly Videos still work");
  // Trying to add an entry fails and changes nothing.
  await after.page.click("text=＋ Add Entry");
  await after.page.fill("#diaryDateInput", "2026-12-03");
  await after.page.click('.mood[data-mood="😊 Happy"]');
  await after.page.fill("#diaryNoteInput", "should not save");
  await after.page.click("#diarySaveButton");
  await after.page.waitForTimeout(300);
  assert.equal(after.dialogs.at(-1), "permission denied for table diary_entries", "saving an entry is refused");
  const count = (await h.pool.query("select count(*)::int n from public.diary_entries")).rows[0].n;
  assert.equal(count, 3, "no diary row added");
  await after.context.close();

  // After rollback: exactly as before.
  sql("supabase/admin/stopgap_diary_rollback.sql");
  const rolledBack = await visit(browser, base, "rolled-back");
  assert.deepEqual(rolledBack.dialogs, []);
  assert.deepEqual(rolledBack.state, before.state, "rollback: the site behaves exactly as before");
  await rolledBack.context.close();

  console.log(`PASS: live site (${LIVE_COMMIT}) with the stopgap — diary blocked with a pop-up "permission denied for table diary_entries" on each visit and an empty Diary page; Songs (21), Memories (2), Videos (2) unaffected; saving a diary entry refused, no row added; rollback restores the exact previous behaviour`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
