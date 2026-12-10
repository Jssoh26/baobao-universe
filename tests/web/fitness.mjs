// Browser journey for 🏆 Baobao Fit against the REAL local test database:
// the level-up / new-form celebration shows once, challenges are logged
// from the page and completed by the server, custom challenges, the
// wardrobe (owned vs locked items, outfits masked to the bear), rest days,
// the partner's companion, and no overflow on a phone.
//   npm run test:fit-web   (after supabase/tests/run.sh)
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
const ANA = `fw-ana-${run}@t`;
const BEN = `fw-ben-${run}@t`;

async function open(browser, email, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(globalThis.BASE);
  await page.waitForSelector("#page5.active");
  return page;
}

async function openFit(page) {
  await page.evaluate(() => goTo(11));
  await page.waitForFunction(() => fitData && document.querySelector("#fitLevel").textContent.startsWith("Level"));
}

async function noOverflow(page, panelId, label) {
  const result = await page.evaluate((id) => {
    const panel = document.getElementById(id);
    const p = panel.getBoundingClientRect();
    const wide = [...panel.querySelectorAll("button, input, select, .fit-stage, .fit-challenge, .fit-item, li, table")]
      .filter((el) => el.getBoundingClientRect().width > 0 && !el.closest(".fit-figure"))
      .filter((el) => el.getBoundingClientRect().right > p.right + 1 || el.getBoundingClientRect().left < p.left - 1)
      .map((el) => `${el.tagName}.${el.getAttribute("class") || ""}#${el.id}`);
    return { pageWide: document.scrollingElement.scrollWidth > window.innerWidth + 1, wide };
  }, panelId);
  assert.equal(result.pageWide, false, `${label}: page scrolls sideways`);
  assert.deepEqual(result.wide, [], `${label}: something sticks out of the panel`);
}

const fit = (email) => h.webRpc(email, "get_my_fitness");

// A level-up during the journey opens the celebration; close it like a person would.
async function dismissCelebration(page) {
  await page.waitForTimeout(150);
  if (await page.locator("#fitCelebrate:not([hidden])").count()) {
    assert.match(await page.textContent("#fitCelebrateTitle"), /Level up!|New form/);
    await page.click("#fitCelebrateClose");
    await page.waitForSelector("#fitCelebrate", { state: "hidden" });
  }
}

let browser;
try {
  globalThis.BASE = await backend.listen();
  await h.webRpc(ANA, "create_couple", { p_name: "Fit pair", p_timezone: "Asia/Singapore", p_display_name: "Ana" });
  const token = (await h.asUser(ANA, "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc(BEN, "accept_couple_invite", { p_token: token, p_display_name: "Ben" });
  const today = (await h.asUser(ANA, "select public.couple_today(public.current_couple_id())::text as d"))[0].d;
  const daysAgo = (n) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  const anaId = await h.user(ANA);

  // Ana: active on 9 of the last 10 days (walks), one exercise, and enough
  // EXP for level 25 → the Fit form (level 20 + 8 active days).
  await h.webRpc(ANA, "add_my_exercise", { p_name: "Squats", p_daily_target: 20 });
  await fit(ANA);
  for (let n = 1; n <= 9; n += 1) {
    await h.pool.query("select public._record_activity($1, 'walk', 'minutes', 20, 'web', $2, $3::date)", [anaId, `${run}-w${n}`, daysAgo(n)]);
  }
  await h.pool.query(
    "insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason) values ($1, $2::date, 'test:seed', 1700, 'Test seed')",
    [anaId, today]);
  await h.pool.query("update public.fitness_companions set synced_through = null where user_id = $1", [anaId]);
  const seeded = await fit(ANA);
  assert.ok(seeded.level >= 20 && seeded.form.key === "fit", `seeded Ana is Fit (level ${seeded.level}, ${seeded.form.key})`);

  browser = await chromium.launch();
  const ana = await open(browser, ANA);

  // --- Home tile, then the celebration (once).
  await ana.waitForFunction(() => /^Lv \d+/.test(document.getElementById("homeFitLevel").textContent));
  assert.match(await ana.textContent("#homeFitLabel"), /Fit/);
  await openFit(ana);
  await ana.waitForSelector("#fitCelebrate:not([hidden])");
  assert.match(await ana.textContent("#fitCelebrateTitle"), /New form: Fit!/);
  assert.match(await ana.textContent("#fitCelebrateText"), new RegExp(`Level 1 → ${seeded.level}`));
  assert.match(await ana.textContent("#fitCelebrateText"), /Unlocked: .*Sweatband/);
  assert.equal(await ana.evaluate(() => document.activeElement.id), "fitCelebrateClose", "focus moves to the dialog");
  await ana.keyboard.press("Escape");
  await ana.waitForSelector("#fitCelebrate", { state: "hidden" });
  await ana.waitForTimeout(200);
  assert.equal((await fit(ANA)).level_up, null, "closing the celebration marks it as seen");

  // --- Companion panel.
  await ana.click("#fitTabCompanion");
  assert.match(await ana.textContent("#fitLevel"), new RegExp(`Level ${seeded.level}`));
  assert.match(await ana.textContent("#fitForm"), /Fit/);
  assert.match(await ana.textContent("#fitStage .fit-emblem"), /Fit/);
  assert.match(await ana.textContent("#fitNextForm"), /Buff/);
  assert.equal(await ana.getAttribute("#fitExpBar", "role"), "progressbar");
  assert.match(await ana.textContent("#fitPartner"), /Ben/);
  assert.match(await ana.textContent("#fitMood"), /day/);
  await ana.locator("#fitPanelCompanion").screenshot({ path: path.join(shots, "fit-companion-desktop.png") });

  // --- Challenges: log the plank from the page; the server completes it.
  await ana.click("#fitTabChallenges");
  const challenges = ana.locator("#fitChallenges .fit-challenge");
  assert.equal(await challenges.count(), 3, "three challenges today");
  const plank = (await fit(ANA)).challenges.find((c) => c.activity === "plank");
  const before = (await fit(ANA)).total_exp;
  await ana.locator(`#fitChallenges [data-id="${plank.id}"] button[type=submit]`).click();
  await ana.waitForSelector(`#fitChallenges [data-id="${plank.id}"].done`);
  await dismissCelebration(ana);
  await ana.locator(".toast", { hasText: /done! \+25 EXP/ }).first().waitFor();
  const afterPlank = await fit(ANA);
  assert.ok(afterPlank.challenges.find((c) => c.id === plank.id).done, "plank done on the server");
  // First activity today: active-day EXP + the challenge + whole minutes of plank.
  assert.equal(afterPlank.total_exp - before, afterPlank.rules.active_day + plank.exp + Math.floor(plank.target / 60),
    "EXP is the server's: active day + challenge + timed minutes");

  // The squat challenge logs reps to the Exercise list.
  const squats = afterPlank.challenges.find((c) => c.slot === 1);
  assert.ok(squats.exercise_id, "the easy challenge uses Ana's own exercise");
  await ana.locator(`#fitChallenges [data-id="${squats.id}"] button[type=submit]`).click();
  await ana.waitForSelector(`#fitChallenges [data-id="${squats.id}"].done`);
  await dismissCelebration(ana);
  const logged = await h.pool.query("select coalesce(sum(reps), 0)::int as n from public.exercise_logs where user_id = $1 and voided_at is null", [anaId]);
  assert.equal(logged.rows[0].n, squats.target, "squats are logged to the Exercise list");

  // --- Custom challenge: add, log, done.
  await ana.fill("#fitCustomActivity", "push-ups");
  await ana.fill("#fitCustomTarget", "20");
  await ana.click("#fitCustomForm button[type=submit]");
  await ana.waitForSelector("#fitCustomList .fit-challenge");
  assert.match(await ana.textContent("#fitCustomList"), /20 reps of push-ups/);
  await ana.locator("#fitCustomList .fit-challenge button[type=submit]").click();
  await ana.waitForSelector("#fitCustomList .fit-challenge.done");
  await dismissCelebration(ana);
  assert.ok((await fit(ANA)).custom_challenges[0].done, "custom challenge done on the server");
  await ana.locator("#fitPanelChallenges").screenshot({ path: path.join(shots, "fit-challenges-desktop.png") });

  // --- Wardrobe: wear a style and a sweatband; locked items stay locked.
  await ana.click("#fitTabWardrobe");
  await ana.locator(".fit-item", { hasText: "Cosy knit" }).click();
  await ana.waitForSelector('.fit-item[aria-pressed="true"]:has-text("Cosy knit")');
  await ana.locator(".fit-item", { hasText: "Sweatband" }).click();
  await ana.waitForSelector('.fit-item[aria-pressed="true"]:has-text("Sweatband")');
  const worn = (await fit(ANA)).equipped;
  assert.equal(worn.style, "style_cosy");
  assert.equal(worn.head, "headband");
  const overlay = await ana.evaluate(() => {
    const el = document.querySelector("#fitWardrobeStage .fit-style");
    const cs = getComputedStyle(el);
    return { hidden: el.hidden, mask: cs.webkitMaskImage || cs.maskImage, blend: cs.mixBlendMode, svg: !!document.querySelector("#fitWardrobeStage .fit-acc svg rect") };
  });
  assert.equal(overlay.hidden, false, "the outfit layer shows");
  assert.match(overlay.mask, /xiaobaobao-main\.webp/, "the outfit is masked by the bear's own sprite");
  assert.equal(overlay.blend, "multiply", "outline and shading stay the bear's own");
  assert.ok(overlay.svg, "the sweatband is a pixel overlay");
  const crown = ana.locator(".fit-item.locked", { hasText: "Crown" });
  assert.equal(await crown.getAttribute("aria-disabled"), "true");
  assert.match(await crown.textContent(), /Level 250/);
  await crown.dispatchEvent("click"); // aria-disabled: still tappable for the unlock hint
  await ana.locator(".toast", { hasText: /Crown: Level 250 to unlock/ }).first().waitFor();
  const forced = await ana.evaluate(() => db.rpc("equip_fitness_item", { p_slot: "head", p_key: "crown" }).then((r) => r.error?.message));
  assert.match(forced || "", /Unlock it first/, "the server refuses locked items");
  await ana.locator("#fitPanelWardrobe").screenshot({ path: path.join(shots, "fit-wardrobe-desktop.png") });

  // --- Journey: weekly rest day, a one-off rest day, recent EXP, rules.
  await ana.click("#fitTabJourney");
  await ana.locator(".fit-weekday", { hasText: "Mon" }).click();
  await ana.locator(".toast", { hasText: /Weekly rest days saved/ }).first().waitFor();
  assert.deepEqual((await fit(ANA)).rest_weekdays, [1]);
  const tomorrow = (() => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
  await ana.fill("#fitRestDate", tomorrow);
  await ana.click("#fitPanelJourney form button[type=submit]");
  await ana.waitForSelector("#fitRestList li button");
  assert.deepEqual((await fit(ANA)).rest_days, [tomorrow]);
  assert.ok(await ana.locator("#fitRecent li").count() >= 3, "recent EXP rows");
  assert.match(await ana.textContent("#fitRules"), /Every 7-day streak/);
  assert.match(await ana.textContent("#fitAscend"), /Unlocks at level 300/);
  assert.equal(await ana.locator('#fitForms li[aria-current="step"]').textContent().then((t) => /Fit/.test(t)), true);

  // --- Ben sees Ana's companion (level, form, outfit), not her logs.
  const ben = await open(browser, BEN);
  await openFit(ben);
  await ben.waitForSelector("#fitPartnerStage .fit-sprite");
  const anaNow = await fit(ANA);
  assert.match(await ben.textContent("#fitPartner"), new RegExp(`Ana[\\s\\S]*Level ${anaNow.level}`));
  assert.match(await ben.textContent("#fitPartner"), /Fit/);
  const benSeesStyle = await ben.evaluate(() => !document.querySelector("#fitPartnerStage .fit-style").hidden);
  assert.ok(benSeesStyle, "Ana's chosen outfit shows on her companion");
  const couple = await h.webRpc(BEN, "get_couple_fitness");
  const anaPublic = couple.members.find((m) => !m.is_me);
  assert.equal(anaPublic.challenges, undefined, "no challenges in the partner view");
  assert.equal(anaPublic.recent, undefined, "no EXP history in the partner view");

  // --- Phone: every tab fits.
  const phone = await open(browser, ANA, true);
  await openFit(phone);
  for (const [tab, panel] of [["#fitTabCompanion", "fitPanelCompanion"], ["#fitTabChallenges", "fitPanelChallenges"],
    ["#fitTabWardrobe", "fitPanelWardrobe"], ["#fitTabJourney", "fitPanelJourney"]]) {
    await phone.click(tab);
    await noOverflow(phone, panel, `phone ${panel}`);
  }
  await phone.click("#fitTabCompanion");
  await phone.locator("#fitPanelCompanion").screenshot({ path: path.join(shots, "fit-companion-phone.png") });
  await phone.click("#fitTabChallenges");
  await phone.locator("#fitPanelChallenges").screenshot({ path: path.join(shots, "fit-challenges-phone.png") });

  for (const p of [ana, ben, phone]) assert.deepEqual(p.errors, [], "no page errors");
  console.log("PASS: Baobao Fit — celebration once, challenges and custom challenges, wardrobe, rest days, partner view, phone layout");
} finally {
  await browser?.close();
  await backend.close?.();
  await h.end();
}
