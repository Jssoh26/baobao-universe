// Browser test of the Exercise stats against the REAL local test database.
// History is seeded relative to the couple's real "today"; the numbers shown
// must match get_exercise_stats (whose rules are covered by the SQL tests).
//   npm run test:stats-web   (after supabase/tests/run.sh)
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

// The sidebar groups related pages: open the group first, like a person would.
async function navTo(page, n) {
  const item = page.locator(`.nav-item[data-page="${n}"]`).first();
  if (!(await item.isVisible())) await page.locator(`.nav-group:has(.nav-item[data-page="${n}"]) .nav-group-toggle`).click();
  await item.click();
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || "/tmp";
const h = createHarness();

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

async function openAs(browser, email, viewport) {
  const context = await browser.newContext(viewport ? { viewport, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  await context.route("https://cdn.jsdelivr.net/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(root, "tests/web/mock-supabase.js"), "utf8") }));
  await context.exposeBinding("__dbRpc", async (_source, userEmail, name, args) => {
    try {
      return { data: await h.webRpc(userEmail, name, args), error: null };
    } catch (error) {
      return { data: null, error: { message: error.message, hint: error.hint ?? null, code: error.code } };
    }
  });
  await context.addInitScript((e) => {
    localStorage.setItem("mockdb", JSON.stringify({
      users: {}, session: { user: { id: "mock", email: e } }, profiles: {}, couples: {}, members: [], invites: [],
      songs: [], diary_entries: [], memories: [], monthly_videos: [], uploads: [],
    }));
  }, email);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "30" : undefined));
  return { page, errors };
}

async function seed() {
  const couple = await h.webRpc("gia@t", "create_couple", { p_name: "Graph", p_timezone: "Asia/Singapore", p_display_name: "Gia" });
  const token = (await h.asUser("gia@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("gus@t", "accept_couple_invite", { p_token: token, p_display_name: "Gus" });
  await h.webRpc("other@t", "create_couple", { p_name: "Other", p_timezone: "UTC", p_display_name: "Olive" });
  await h.webRpc("other@t", "add_my_exercise", { p_name: "Planks", p_daily_target: 3 });

  const ex = {};
  for (const [email, name, target, startOffset] of [["gia@t", "Push-ups", 10, 10], ["gia@t", "Sit-ups", 20, 10], ["gus@t", "Squats", 30, 3]]) {
    ex[name] = (await h.webRpc(email, "add_my_exercise", { p_name: name, p_daily_target: target })).id;
    await h.pool.query(
      "update public.exercise_targets set effective_from = public.couple_today($1) - $2::int where exercise_id = $3",
      [couple, startOffset, ex[name]]);
  }
  const log = async (email, name, offset, reps) => {
    const { rows } = await h.pool.query(
      `select (public._record_exercise_log($1, $2, $3, now(), 'web', $4, null, null, null, null,
               public.couple_today($5) - $6::int) ->> 'log_id') as id`,
      [await h.user(email), ex[name], reps, `seed:${email}:${name}:${offset}:${reps}`, couple, offset]);
    return rows[0].id;
  };
  // Gia: full days, one missed day (-5), one partial day (-4), today in progress.
  for (const offset of [10, 9, 8, 7, 6]) { await log("gia@t", "Push-ups", offset, 10); await log("gia@t", "Sit-ups", offset, 20); }
  await log("gia@t", "Push-ups", 4, 7); await log("gia@t", "Sit-ups", 4, 20);
  // Day -3 clears the carry-over from the missed and partial days (13 + 20 owed).
  await log("gia@t", "Push-ups", 3, 23); await log("gia@t", "Sit-ups", 3, 40);
  for (const offset of [2, 1]) { await log("gia@t", "Push-ups", offset, 10); await log("gia@t", "Sit-ups", offset, 20); }
  await log("gia@t", "Push-ups", 0, 5);
  // Gus: smaller history, different exercise.
  await log("gus@t", "Squats", 3, 30); await log("gus@t", "Squats", 2, 30);
  const gusPartial = await log("gus@t", "Squats", 1, 15);
  return { couple, gusPartial };
}

let browser;
try {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/index.html`;
  await seed();
  const expected7 = await h.webRpc("gia@t", "get_exercise_stats", { p_days: 7 });
  const gia7 = expected7.members.find((m) => m.display_name === "Gia");
  const gus7 = expected7.members.find((m) => m.display_name === "Gus");
  const pct = (v) => (v === null ? "—" : `${Math.round(Number(v) * 100)}%`);

  browser = await chromium.launch();
  const a = await openAs(browser, "gia@t");
  await a.page.goto(base);
  await a.page.waitForSelector("#page5.active");
  await navTo(a.page, 7);
  await a.page.click('[data-inner-tabs="exercise"] [data-tab="stats"]');
  await a.page.waitForSelector(".stats-person");

  const giaCard = a.page.locator(".stats-person", { hasText: "Gia" });
  const gusCard = a.page.locator(".stats-person", { hasText: "Gus" });
  const tile = (card, label) => card.locator(".stat-tile", { hasText: label }).locator("strong").innerText();

  assert.equal(await tile(giaCard, "On-time rate"), pct(gia7.summary.on_time_rate));
  assert.equal(await tile(giaCard, "Avg completion"), pct(gia7.summary.avg_completion));
  assert.equal(await tile(giaCard, "Current streak"), `${gia7.summary.current_streak} 🔥`);
  assert.equal(await tile(giaCard, "Longest streak"), String(gia7.summary.longest_streak));
  assert.equal(await tile(gusCard, "On-time rate"), pct(gus7.summary.on_time_rate));
  assert.equal(gia7.summary.scheduled_days, 7);
  // -7, -6 ✓ · -5 missed ✗ · -4 partial ✗ · -3 clears carry ✓ · -2 ✓ · -1 ✓
  assert.equal(gia7.summary.on_time_days, 5);
  assert.equal(gia7.summary.current_streak, 3, "streak resumes once carried reps are cleared");

  // Day strip: 7 finished days + today; missed day shows ✗ and 0%; no-goal days for Gus show –
  assert.equal(await giaCard.locator(".day-cell").count(), 8);
  const missed = giaCard.locator(".day-cell").nth(2); // today-5
  assert.equal((await missed.innerText()).includes("✗"), true);
  assert.match(await missed.getAttribute("aria-label"), /0% of the day's target, 10 carried over|0% of the day's target.*not on time/);
  assert.match(await giaCard.locator(".day-cell.today").getAttribute("aria-label"), /in progress/);
  assert.equal(await gusCard.locator(".day-cell.level-none").count(), 4, "Gus's days before he started are no-goal days");
  await giaCard.locator(".day-cell").nth(3).click(); // today-4: partial push-ups with carryover
  assert.match(await giaCard.locator(".day-detail").innerText(), /Push-ups 7\/10 \(\+10 carried\)/);

  // Weekly table and history
  assert.ok(await giaCard.locator(".weekly-table tbody tr", { hasText: "Push-ups" }).count() === 1);
  await giaCard.locator(".stats-history summary").click();
  assert.match(await giaCard.locator(".stats-history").innerText(), /✗ not on time/);

  // Fair-play comparison names a leader and explains why
  assert.match(await a.page.locator("#statsCompare").innerText(), /is ahead on consistency|Neck and neck/);
  await a.page.locator("#page7 .stats-explainer summary").click();
  assert.match(await a.page.locator("#page7 .stats-explainer").innerText(), /carried-over reps/);

  // 30-day view
  await a.page.click('[data-stats-days="30"]');
  await a.page.waitForFunction(() => document.querySelectorAll(".stats-person")[0]?.querySelectorAll(".day-cell").length === 31);
  assert.equal(await a.page.getAttribute('[data-stats-days="30"]', "aria-pressed"), "true");
  const expected30 = await h.webRpc("gia@t", "get_exercise_stats", { p_days: 30 });
  assert.equal(await tile(giaCard, "On-time rate"), pct(expected30.members.find((m) => m.display_name === "Gia").summary.on_time_rate));
  await a.page.screenshot({ path: path.join(shots, "phase2b-stats-desktop.png"), fullPage: false });

  // Gus fixes his partial day from the page; his on-time rate and streak update.
  const b = await openAs(browser, "gus@t", { width: 375, height: 800 });
  await b.page.goto(base);
  await b.page.waitForSelector("#page5.active");
  await b.page.click("#mobileMenuButton");
  await navTo(b.page, 7);
  await b.page.waitForSelector(".stats-person", { state: "attached" });
  await b.page.waitForTimeout(400);
  const gusMine = b.page.locator(".stats-person", { hasText: "Gus (you)" });
  const before = await tile(gusMine, "On-time rate");
  assert.equal(before, pct(gus7.summary.on_time_rate));
  await b.page.locator(".exercise-board.mine .exercise-recent summary").click();
  await b.page.locator(".exercise-log", { hasText: "15 Squats" }).getByRole("button", { name: /Fix/ }).click();
  await b.page.waitForFunction(() => [...document.querySelectorAll(".stats-person")]
    .find((c) => c.textContent.includes("Gus (you)"))?.querySelector(".stat-tile strong")?.textContent === "100%");
  assert.equal(await tile(gusMine, "Current streak"), "3 🔥", "fixing the check-in completes a 3-day streak");
  assert.ok(await b.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  await b.page.click('[data-inner-tabs="exercise"] [data-tab="stats"]');
  await b.page.locator(".stats-panel").first().scrollIntoViewIfNeeded();
  await b.page.screenshot({ path: path.join(shots, "phase2b-stats-phone.png"), fullPage: true });

  // A second couple sees only itself.
  const o = await openAs(browser, "other@t");
  await o.page.goto(base);
  await o.page.waitForSelector("#page5.active");
  await navTo(o.page, 7);
  await o.page.waitForSelector(".stats-person", { state: "attached" });
  // Only the data areas: the add-exercise dropdown lists "Push-ups" as a preset.
  const otherText = (await o.page.locator("#exerciseBoards").innerText()) + (await o.page.locator("#exercisePanelStats").innerText());
  assert.ok(!/Gia|Gus|Push-ups|Squats/.test(otherText), "another couple's page shows none of our stats");
  assert.match(otherText, /Olive/);

  assert.deepEqual([...a.errors, ...b.errors, ...o.errors], [], "no page errors");
  console.log("PASS: exercise stats — tiles match the database, 7/30-day toggle, missed/no-goal/partial days, carryover detail, weekly table, history, fair-play leader, correction updates stats, phone layout, second couple isolated");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
  await h.end();
}
