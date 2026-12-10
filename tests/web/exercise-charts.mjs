// Browser test of the Exercise charts against the REAL local test database:
// daily reps bar chart (7/30 days, goals, tooltip, table), calories burned,
// and the 12-month trend (reps + on-time per month), checked against an
// independent calculation from the ledger and the raw logs. Desktop + phone.
//   npm run test:charts-web   (after supabase/tests/run.sh)
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";
import { createRealBackend } from "./real-backend.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || os.tmpdir();
const h = createHarness();
const backend = createRealBackend(h, root);

// Same per-rep table as exercise-charts.js (kept in sync on purpose).
const PER_REP = { pushup: 0.4, situp: 0.25, squat: 0.35, dance: 0.3 };
const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");
const kcal = (rows) => rows.reduce((s, r) => s + r.reps * (PER_REP[slug(r.exercise)] ?? 0.3), 0);

async function seed() {
  const couple = await h.webRpc("ec-ada@t", "create_couple", { p_name: "Charts", p_timezone: "Asia/Singapore", p_display_name: "Ada" });
  const token = (await h.asUser("ec-ada@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("ec-ben@t", "accept_couple_invite", { p_token: token, p_display_name: "Ben" });
  const ex = {};
  for (const [email, name, target, start] of [
    ["ec-ada@t", "Push-ups", 10, 75], ["ec-ada@t", "Sit-ups", 20, 75], ["ec-ben@t", "Squats", 20, 40]]) {
    ex[name] = (await h.webRpc(email, "add_my_exercise", { p_name: name, p_daily_target: target })).id;
    await h.pool.query("update public.exercise_targets set effective_from = public.couple_today($1) - $2::int where exercise_id = $3",
      [couple, start, ex[name]]);
  }
  // An exercise with no goal (only logs): counts for reps and calories.
  ex.Dance = (await h.webRpc("ec-ben@t", "add_my_exercise", { p_name: "Dance", p_daily_target: 5 })).id;
  await h.pool.query("update public.exercise_targets set paused = true where exercise_id = $1", [ex.Dance]);
  const log = async (email, name, offset, reps) => h.pool.query(
    `select public._record_exercise_log($1, $2, $3, now(), 'web', $4, null, null, null, null, public.couple_today($5) - $6::int)`,
    [await h.user(email), ex[name], reps, `ec:${email}:${name}:${offset}`, couple, offset]);
  for (let offset = 75; offset >= 0; offset--) {
    // Misses some days, then clears the carry-over the next day (on time again).
    if (offset % 7 !== 3) await log("ec-ada@t", "Push-ups", offset, offset === 0 ? 4 : offset % 7 === 2 ? 20 : 10);
    if (offset % 5 !== 0) await log("ec-ada@t", "Sit-ups", offset, offset % 5 === 4 ? 40 : 20);
    if (offset <= 40 && offset % 2 === 0) await log("ec-ben@t", "Squats", offset, 30);
  }
  await log("ec-ben@t", "Dance", 2, 50);
  return couple;
}

// Independent month buckets: per day from the ledger, then per month.
async function expectedMonthly(email, today) {
  const uid = await h.user(email);
  const ledger = (await h.pool.query(
    "select day::text, scheduled, daily_target, logged, remaining from public.exercise_ledger($1, $2::date)", [uid, today])).rows;
  const days = new Map();
  for (const r of ledger) {
    const d = days.get(r.day) || { scheduled: false, onTime: true, completion: [] };
    if (r.scheduled) {
      d.scheduled = true;
      d.onTime &&= r.remaining === 0;
      d.completion.push(Math.min(1, r.logged / r.daily_target));
    }
    days.set(r.day, d);
  }
  const months = {};
  for (const [day, d] of days) {
    if (!d.scheduled || day >= today) continue;
    const m = day.slice(0, 7);
    months[m] ||= { scheduled: 0, onTime: 0 };
    months[m].scheduled++;
    if (d.onTime) months[m].onTime++;
  }
  const reps = (await h.pool.query(
    `select to_char(l.workout_date, 'YYYY-MM') as m, e.name as exercise, sum(l.reps)::int as reps
       from public.exercise_logs l join public.exercises e on e.id = l.exercise_id
      where l.user_id = $1 and l.voided_at is null group by 1, 2`, [uid])).rows;
  return { months, reps };
}

async function open(browser, email, base, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(7));
  await page.click("#exerciseTabStats");
  await page.waitForSelector("#statsDailyChart .chart-svg");
  await page.waitForSelector("#statsMonthly .chart-svg");
  return page;
}

let browser;
try {
  const base = await backend.listen();
  const couple = await seed();
  const today = (await h.pool.query("select public.couple_today($1)::text as d", [couple])).rows[0].d;
  browser = await chromium.launch();

  const ada = await open(browser, "ec-ada@t", base);
  const stats7 = await h.webRpc("ec-ada@t", "get_exercise_stats", { p_days: 7 });
  const meStats = stats7.members.find((m) => m.display_name === "Ada");
  const benStats = stats7.members.find((m) => m.display_name === "Ben");

  // --- Daily chart: 7 finished days + today, legend, colours follow the person. ---
  const daily = "#statsDailyChart";
  assert.equal(await ada.locator(`${daily} .chart-group`).count(), 8);
  assert.deepEqual(await ada.locator(`${daily} .chart-legend-item`).allTextContents(), ["You", "Ben", "Daily goal"]);
  const firstFill = await ada.locator(`${daily} .chart-group .chart-bar`).first().getAttribute("fill");
  assert.equal(firstFill, "var(--chart-mine)", "you are always the blue series");
  assert.equal(await ada.locator(`${daily} .chart-group.faded`).count(), 1, "today is drawn lighter");
  assert.ok(await ada.locator(`${daily} .chart-goal`).count() >= 7, "goal markers drawn");

  // Tooltip for a finished day matches the stats.
  const dayIndex = 5;
  const day = meStats.days[dayIndex];
  const benDay = benStats.days[dayIndex];
  await ada.hover(`${daily} .chart-group:nth-of-type(${dayIndex + 1}) .chart-hit`);
  const tip = await ada.locator(`${daily} .chart-tip`).innerText();
  assert.match(tip, new RegExp(`${day.logged} reps\\s+You · goal ${day.target} · ~${Math.round(kcal(day.exercises.map((e) => ({ exercise: e.name, reps: e.logged }))))} kcal`));
  assert.match(tip, new RegExp(`${benDay.logged} reps\\s+Ben`));
  // Keyboard focus shows it too.
  await ada.focus(`${daily} .chart-group:nth-of-type(2) .chart-hit`);
  assert.equal(await ada.isVisible(`${daily} .chart-tip`), true);

  // Table view has every day.
  await ada.click(`${daily} .chart-table summary`);
  assert.equal(await ada.locator(`${daily} .chart-table tbody tr`).count(), 8);

  // --- Calories burned tile = reps × per-rep estimate over the range. ---
  const kcalTiles = await ada.locator(".stats-person .stat-tile", { hasText: "Calories burned" }).locator("strong").allTextContents();
  assert.deepEqual(kcalTiles, [meStats, benStats].map((m) => `~${Math.round(kcal(m.weekly)).toLocaleString("en-SG")} kcal`));
  assert.ok(benStats.weekly.some((w) => w.exercise === "Dance"), "an exercise without a goal still counts");

  // --- 30 days. ---
  await ada.click('[data-stats-days="30"]');
  await ada.waitForFunction(() => document.querySelectorAll("#statsDailyChart .chart-group").length === 31);

  // --- Monthly trend vs an independent calculation. ---
  const monthly = await h.webRpc("ec-ada@t", "get_exercise_monthly", { p_months: 12 });
  assert.equal(monthly.today, today);
  for (const email of ["ec-ada@t", "ec-ben@t"]) {
    const member = monthly.members.find((m) => m.display_name === (email === "ec-ada@t" ? "Ada" : "Ben"));
    assert.equal(member.months.length, 12);
    const exp = await expectedMonthly(email, today);
    for (const row of member.months) {
      const m = row.month.slice(0, 7);
      const reps = exp.reps.filter((r) => r.m === m).reduce((s, r) => s + r.reps, 0);
      assert.equal(row.reps, reps, `${email} ${m} reps`);
      assert.equal(row.scheduled_days, exp.months[m]?.scheduled ?? 0, `${email} ${m} goal days`);
      assert.equal(row.on_time_days, exp.months[m]?.onTime ?? 0, `${email} ${m} on-time days`);
    }
  }
  assert.ok(monthly.members[0].months.filter((m) => m.reps > 0).length >= 3, "seed spans at least 3 months");
  await assert.rejects(h.webRpc("ec-ada@t", "get_exercise_monthly", { p_months: 99 }), /between 1 and 24/);
  await assert.rejects(h.asUser("ec-ada@t", "select public._exercise_person_monthly($1, current_date, current_date)",
    [await h.user("ec-ben@t")]), /permission denied/);

  const monthlyHost = "#statsMonthly";
  assert.equal(await ada.locator(`${monthlyHost} .chart`).count(), 2, "reps chart + on-time chart");
  assert.equal(await ada.locator(`${monthlyHost} .chart`).first().locator(".chart-group").count(), 12);
  const meMonths = monthly.members.find((m) => m.is_me === undefined ? m.display_name === "Ada" : m.display_name === "Ada").months;
  const last = meMonths[11];
  await ada.hover(`${monthlyHost} .chart >> nth=0 >> .chart-group:nth-of-type(12) .chart-hit`);
  const mtip = await ada.locator(`${monthlyHost} .chart >> nth=0 >> .chart-tip`).innerText();
  assert.match(mtip, /\(so far\)/);
  assert.match(mtip, new RegExp(`${last.reps.toLocaleString("en-SG")} reps\\s+You · ~${Math.round(kcal(last.by_exercise)).toLocaleString("en-SG")} kcal`));
  await ada.click(`${monthlyHost} .chart-table summary`);
  const firstRow = await ada.locator(`${monthlyHost} .chart-table tbody tr`).first().innerText();
  assert.match(firstRow, new RegExp(`${last.on_time_days}/${last.scheduled_days} days`));
  await ada.screenshot({ path: path.join(shots, "exercise-charts-desktop.png"), fullPage: true });

  // --- Partner's view: Ben is "You" (blue), Ada is the partner. Phone layout. ---
  const ben = await open(browser, "ec-ben@t", base, true);
  assert.deepEqual(await ben.locator("#statsDailyChart .chart-legend-item").allTextContents(), ["You", "Ada", "Daily goal"]);
  assert.equal(await ben.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "no sideways scrolling");
  const svgWidth = await ben.locator("#statsDailyChart .chart-svg").evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(svgWidth <= 375, "chart fits the phone");
  await ben.locator("#statsDailyChart").scrollIntoViewIfNeeded();
  await ben.tap("#statsDailyChart .chart-group:nth-of-type(4) .chart-hit");
  assert.equal(await ben.isVisible("#statsDailyChart .chart-tip"), true, "tap shows the tooltip");
  await ben.locator("#statsDailyChart").screenshot({ path: path.join(shots, "exercise-daily-chart-phone.png") });
  await ben.locator("#statsMonthly").screenshot({ path: path.join(shots, "exercise-monthly-phone.png") });

  for (const page of [ada, ben]) assert.deepEqual(page.errors, []);
  console.log("PASS: exercise charts — daily reps bars (7/30 days, goal markers, today lighter, tooltip on hover/focus/tap, table), calories burned estimate, 12-month reps + on-time trend matching an independent ledger calculation, colours follow the person, partner view, phone layout");
} finally {
  await browser?.close();
  backend.server.close();
  await h.pool.end();
}
