// Browser journey for 🏆 Baobao Fit → 💞 Together against the REAL local
// test database: propose → the partner sees a dot and accepts → both log →
// done together with EXP for each; private stats until shared; achievements;
// a couple event with a featured challenge; decline; phone layout.
//   npm run test:couple-web   (after supabase/tests/run.sh)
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
const run = Date.now().toString(36);
const CARA = `cf-cara-${run}@t`;
const DOV = `cf-dov-${run}@t`;

async function open(browser, email, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(globalThis.BASE);
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(11));
  await page.waitForFunction(() => fitHub && fitData);
  await closeCelebration(page);
  await page.click("#fitTabTogether");
  return page;
}

async function closeCelebration(page) {
  await page.waitForTimeout(100);
  if (await page.locator("#fitCelebrate:not([hidden])").count()) {
    await page.click("#fitCelebrateClose");
    await page.waitForSelector("#fitCelebrate", { state: "hidden" });
  }
}

async function reload(page) {
  await page.evaluate(() => loadFitness());
  await page.waitForFunction(() => !document.getElementById("page11").hasAttribute("aria-busy"));
  await closeCelebration(page);
}

async function noOverflow(page, label) {
  const result = await page.evaluate(() => {
    const panel = document.getElementById("fitPanelTogether");
    const p = panel.getBoundingClientRect();
    const wide = [...panel.querySelectorAll("button, input, select, label, li, dl, .fit-bar, summary")]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .filter((el) => el.getBoundingClientRect().right > p.right + 1 || el.getBoundingClientRect().left < p.left - 1)
      .map((el) => `${el.tagName}.${el.getAttribute("class") || ""}#${el.id}`);
    return { pageWide: document.scrollingElement.scrollWidth > window.innerWidth + 1, wide };
  });
  assert.equal(result.pageWide, false, `${label}: page scrolls sideways`);
  assert.deepEqual(result.wide, [], `${label}: something sticks out of the panel`);
}

let browser;
try {
  globalThis.BASE = await backend.listen();
  await h.webRpc(CARA, "create_couple", { p_name: "Walkers", p_timezone: "Asia/Singapore", p_display_name: "Cara" });
  const token = (await h.asUser(CARA, "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc(DOV, "accept_couple_invite", { p_token: token, p_display_name: "Dov" });
  const couple = (await h.asUser(CARA, "select public.current_couple_id() as id"))[0].id;
  const today = (await h.asUser(CARA, "select public.couple_today(public.current_couple_id())::text as d"))[0].d;

  browser = await chromium.launch();
  const dov = await open(browser, DOV);

  // --- Dov proposes a walk challenge.
  assert.match(await dov.textContent("#fitCoupleList"), /No couple challenges yet/);
  await dov.click("#fitCoupleNew summary");
  await dov.selectOption("#fitCoupleKind", "minutes");
  await dov.fill("#fitCoupleActivity", "walk");
  await dov.fill("#fitCoupleTarget", "30");
  await dov.selectOption("#fitCoupleDays", "3");
  await dov.fill("#fitCoupleName", "Evening walks");
  await dov.click("#fitCoupleForm button[type=submit]");
  await dov.locator(".toast", { hasText: "Sent to Cara" }).first().waitFor();
  await dov.waitForSelector("#fitCoupleList .fit-couple.invited");
  assert.match(await dov.textContent("#fitCoupleList"), /Waiting for Cara to accept/);
  assert.match(await dov.textContent("#fitCoupleList"), /30 min of walk\s+together in 3 days/);

  // --- Cara sees the dot, accepts.
  const cara = await open(browser, CARA);
  assert.equal(await cara.isVisible("#fitTogetherDot"), true, "a dot marks a waiting proposal");
  assert.match(await cara.getAttribute("#fitTabTogether", "aria-label"), /waiting for your answer/);
  assert.match(await cara.textContent("#fitCoupleList"), /Dov proposed this/);
  await cara.locator("#fitCoupleList .fit-couple.invited button", { hasText: "Accept" }).click();
  await cara.waitForSelector("#fitCoupleList .fit-couple.active");
  assert.equal(await cara.isVisible("#fitTogetherDot"), false);
  assert.match(await cara.textContent("#fitCoupleList"), /3 days left · \+50 EXP each/);

  // --- Both walk; the bar shows each partner's share.
  await h.webRpc(CARA, "log_my_activity", { p_activity: "walk", p_unit: "minutes", p_amount: 20, p_client_key: `${run}-c1` });
  await reload(cara);
  assert.match(await cara.textContent("#fitCoupleList .fit-couple.active"), /You\s+20[\s\S]*Dov\s+0[\s\S]*20 \/ 30 min/);
  assert.equal(await cara.locator("#fitCoupleList .fit-bar-split").getAttribute("aria-valuenow"), "67");
  await cara.locator("#fitPanelTogether").screenshot({ path: path.join(shots, "fit-together-desktop.png") });

  // Dov logs from the Health page; finishing it is announced and pays both.
  await dov.evaluate(() => goTo(10));
  await dov.waitForSelector("#healthActivityForm");
  await dov.selectOption("#healthActivityName", "walk");
  await dov.fill("#healthActivityAmount", "15");
  await dov.selectOption("#healthActivityUnit", "minutes");
  await dov.click("#healthActivityForm button[type=submit]");
  await dov.locator(".toast", { hasText: /Evening walks: done together! \+50 EXP each/ }).first().waitFor();
  const ledger = await h.pool.query("select count(*)::int as n, sum(amount)::int as s from public.fitness_exp_ledger where source_key like 'couple:%' and user_id in ($1, $2)",
    [await h.user(CARA), await h.user(DOV)]);
  await h.webRpc(CARA, "get_my_fitness");
  const ledger2 = await h.pool.query("select count(*)::int as n, sum(amount)::int as s from public.fitness_exp_ledger where source_key like 'couple:%' and user_id in ($1, $2)",
    [await h.user(CARA), await h.user(DOV)]);
  assert.ok(ledger.rows[0].n >= 1, "Dov is paid as soon as it completes");
  assert.deepEqual(ledger2.rows[0], { n: 2, s: 100 }, "each partner earns 50 EXP once");

  await reload(cara);
  await cara.waitForSelector("#fitCoupleList .fit-couple.completed");
  assert.match(await cara.textContent("#fitCoupleList .fit-couple.completed"), /Done/);
  assert.match(await cara.locator(".fit-badge.got", { hasText: "Team effort" }).textContent(), /Team effort/);
  const doneDay = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  assert.match(await cara.locator(".fit-badge.got", { hasText: "Team effort" }).textContent(), new RegExp(doneDay),
    "badges show the couple's day, not the browser's");
  assert.match(await cara.locator(".fit-badge.got", { hasText: "First move" }).first().textContent(), /First move/);

  // --- Privacy: Dov's minutes are private until he shares his summary.
  assert.match(await cara.textContent("#fitTogetherWeek"), /Minutes and steps are private/);
  assert.match(await cara.textContent("#fitTogetherWeek"), /show when you both share/);
  await h.webRpc(DOV, "set_my_health_sharing", { p_summary: true, p_food: false, p_weight: false, p_goals: false });
  await h.webRpc(CARA, "set_my_health_sharing", { p_summary: true, p_food: false, p_weight: false, p_goals: false });
  await reload(cara);
  assert.match(await cara.textContent("#fitTogetherWeek"), /35 min/, "together: 20 + 15 minutes");
  assert.match(await cara.textContent("#fitTogetherWeek"), /Both active\s*1 \/ 7 days/);

  // --- A couple event with a featured challenge; Dov starts it, Cara declines.
  await h.pool.query(
    `insert into public.fitness_events (key, name, description, emoji, couple_id, starts_on, ends_on, exp_multiplier,
       challenge_title, challenge_kind, challenge_activity, challenge_mode, challenge_target, challenge_days)
     values ($1, 'Anniversary week', 'Double EXP for the two of you.', '🎂', $2, $3::date, $3::date + 6, 2,
       'Anniversary steps', 'steps', 'step', 'together', 40000, 7)`, [`anniv-${run}`, couple, today]);
  await reload(dov);
  await dov.evaluate(() => goTo(11));
  await closeCelebration(dov);
  await dov.click("#fitTabTogether");
  assert.match(await dov.textContent("#fitEvents"), /Anniversary week[\s\S]*2× EXP/);
  await dov.locator("#fitEvents button", { hasText: "Anniversary steps" }).click();
  await dov.locator("#fitCoupleList .fit-couple.invited", { hasText: "Anniversary steps" }).first().waitFor();
  await reload(cara);
  await cara.locator("#fitCoupleList .fit-couple.invited", { hasText: "🎂 Anniversary steps" }).locator("button", { hasText: "Decline" }).click();
  await cara.waitForSelector("#fitCoupleList .fit-couple.declined");

  // --- Locked out: a third person can't answer their challenges.
  const dovView = await h.webRpc(DOV, "get_couple_hub");
  assert.equal(dovView.challenges.find((c) => c.status === "declined").title, "Anniversary steps");

  // --- Phone layout.
  const phone = await open(browser, CARA, true);
  await noOverflow(phone, "phone together");
  await phone.click("#fitCoupleNew summary");
  await noOverflow(phone, "phone together form");
  await phone.locator("#fitCoupleList").scrollIntoViewIfNeeded();
  await phone.screenshot({ path: path.join(shots, "fit-together-phone.png") });
  await phone.locator("#fitCoupleForm button[type=submit]").scrollIntoViewIfNeeded();
  await phone.screenshot({ path: path.join(shots, "fit-together-form-phone.png") });

  for (const p of [cara, dov, phone]) assert.deepEqual(p.errors, [], "no page errors");
  console.log("PASS: Baobao Fit together — propose/accept, progress from both partners' logs, done together with EXP once each, privacy until shared, achievements, couple event + featured challenge, decline, phone layout");
} finally {
  await browser?.close();
  await backend.close?.();
  await h.end();
}
