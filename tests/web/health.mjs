// Browser journeys for the Health page against the REAL local test database:
// profile → estimated targets, manual override, meal logging/editing/removal,
// water, weight, activity, private-by-default partner view and sharing,
// missing-day display, and no horizontal overflow on a phone.
//   npm run test:health-web   (after supabase/tests/run.sh)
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
const ADA = `hw-ada-${run}@t`;
const BEN = `hw-ben-${run}@t`;

async function open(browser, email, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(page.base || globalThis.BASE);
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(10));
  await page.waitForSelector("#healthMembers .health-card");
  return page;
}

async function noOverflow(page, label) {
  const result = await page.evaluate(() => {
    const doc = document.scrollingElement;
    const wide = [...document.querySelectorAll("#page10 input, #page10 select, #page10 button, #page10 .home-card")]
      .filter((el) => el.offsetParent !== null)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const card = el.closest(".home-card") || document.getElementById("page10");
        const c = card.getBoundingClientRect();
        return r.right > c.right + 1 || r.left < c.left - 1;
      })
      .map((el) => `${el.tagName}#${el.id || ""}.${el.className} "${el.textContent.trim().slice(0, 30)}"`);
    return { pageWide: doc.scrollWidth > window.innerWidth + 1, wide };
  });
  assert.equal(result.pageWide, false, `${label}: page scrolls sideways`);
  assert.deepEqual(result.wide, [], `${label}: controls overflow their card`);
}

let browser;
try {
  globalThis.BASE = await backend.listen();
  await h.webRpc(ADA, "create_couple", { p_name: "Health", p_timezone: "Asia/Singapore", p_display_name: "Ada" });
  const token = (await h.asUser(ADA, "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc(BEN, "accept_couple_invite", { p_token: token, p_display_name: "Ben" });
  browser = await chromium.launch();

  // --- Ada: no profile yet → hint; nothing logged → grey "missing", not 0.
  const ada = await open(browser, ADA);
  assert.equal(await ada.isVisible("#healthSetupHint"), true, "setup hint shown before a profile exists");
  assert.match(await ada.locator("#healthMembers .health-card.mine").innerText(), /Nothing logged yet today/);
  assert.equal(await ada.locator("#healthMembers .health-card.mine .hbar-missing").count() > 0, true, "missing bars are striped grey");
  assert.match(await ada.locator("#healthMembers .health-card:not(.mine)").innerText(), /keeps food and energy private/,
    "partner private by default");

  // --- Profile → targets estimated by the server.
  await ada.click("#healthTabProfile");
  await ada.selectOption("#hpGoal", "maintain");
  await ada.fill("#hpBirth", "1994-06-01");
  await ada.selectOption("#hpSex", "female");
  await ada.fill("#hpHeight", "165");
  await ada.fill("#hpWeight", "60");
  await ada.selectOption("#hpActivity", "moderate");
  await ada.fill("#hpAllergies", "Peanuts, shellfish");
  await ada.click("#healthProfileForm button[type=submit]");
  await ada.waitForFunction(() => document.querySelector("#healthTargets")?.textContent.includes("Estimated for you"));
  const info = await h.webRpc(ADA, "get_my_health");
  assert.equal(info.target.source, "calculated");
  assert.match(await ada.locator("#healthTargets").innerText(), new RegExp(info.target.calories.toLocaleString("en-SG")));
  await ada.click("#healthTargetsWhy summary");
  assert.match(await ada.locator("#healthTargetsExplain").innerText(), /Mifflin-St Jeor/);
  assert.match(await ada.locator("#healthTargetsExplain").innerText(), /not medical advice/);

  // Manual override below 1,200 is refused in the page; 1,900 works.
  await ada.click(".health-override summary");
  await ada.fill("#htCalories", "1000");
  await ada.click("#healthTargetsForm button[type=submit]");
  await ada.waitForSelector(".toast-error");
  await ada.fill("#htCalories", "1900");
  await ada.fill("#htProtein", "100");
  await ada.click("#healthTargetsForm button[type=submit]");
  await ada.waitForFunction(() => document.querySelector("#healthTargets")?.textContent.includes("Your own targets"));
  assert.equal((await h.webRpc(ADA, "get_my_health")).target.calories, 1900);
  await ada.click("#htUseCalculated");
  await ada.waitForFunction(() => document.querySelector("#healthTargets")?.textContent.includes("Estimated for you"));

  // --- Food: two items, validation, edit, remove.
  await ada.click("#healthTabFood");
  await ada.fill("#foodItems .food-item:nth-child(1) input[data-k=name]", "Chicken rice");
  await ada.click("#foodSubmit");
  assert.match(await ada.locator("#foodFormStatus").innerText(), /needs calories/, "calories required before saving");
  await ada.fill("#foodItems .food-item:nth-child(1) input[data-k=calories]", "600");
  await ada.fill("#foodItems .food-item:nth-child(1) input[data-k=protein_g]", "30");
  await ada.click("text=＋ Add another item");
  await ada.fill("#foodItems .food-item:nth-child(2) input[data-k=name]", "Teh peng");
  await ada.fill("#foodItems .food-item:nth-child(2) input[data-k=calories]", "120");
  assert.match(await ada.locator("#foodFormTotal").innerText(), /About 720 kcal/);
  await ada.selectOption("#foodMeal", "lunch");
  await ada.click("#foodSubmit");
  await ada.waitForSelector("#foodList .food-entry");
  assert.match(await ada.locator("#foodListTotal").innerText(), /720 kcal/);
  await ada.click("#foodList .food-entry button:has-text('Edit')");
  await ada.fill("#foodItems .food-item:nth-child(2) input[data-k=calories]", "80");
  await ada.click("#foodSubmit");
  await ada.waitForFunction(() => document.querySelector("#foodListTotal")?.textContent.includes("680"));
  const day = await h.webRpc(ADA, "get_health_day", {});
  assert.equal(Number(day.members.find((m) => m.is_me).consumed.calories), 680, "server total matches the page");

  // --- Today: totals, water, weight, activity (burned is server-side).
  await ada.click("#healthTabToday");
  await ada.click("text=＋ 250 ml");
  await ada.waitForFunction(() => document.querySelector("#healthWaterLine")?.textContent.includes("250 ml"));
  await ada.click("#healthWaterUndo");
  await ada.waitForFunction(() => document.querySelector("#healthWaterLine")?.textContent.includes("Optional"));
  await ada.selectOption("#healthActivityName", "walk");
  await ada.fill("#healthActivityAmount", "30");
  await ada.click("#healthActivityForm button[type=submit]");
  await ada.waitForSelector("#healthMembers .activity-list li");
  const mine = await ada.locator("#healthMembers .health-card.mine").innerText();
  assert.match(mine, /680/);
  const burned = (await h.webRpc(ADA, "get_health_day", {})).members.find((m) => m.is_me).burned_kcal;
  assert.ok(Number(burned) > 0);
  assert.match(mine, new RegExp(`Burned\\s+${Math.round(burned)}`));
  await ada.fill("#healthWeightInput", "59.4");
  await ada.click("#healthWeightForm button[type=submit]");
  await ada.waitForFunction(() => document.querySelector("#healthMembers .health-card.mine")?.textContent.includes("59.4 kg"));
  await ada.screenshot({ path: path.join(shots, "health-today-desktop.png"), fullPage: false });

  // Previous day: nothing logged → missing, quick-add disabled.
  await ada.click("#healthPrevDay");
  await ada.waitForFunction(() => document.querySelector("#healthDayLabel")?.textContent !== "Today");
  assert.match(await ada.locator("#healthMembers .health-card.mine").innerText(), /Nothing logged that day/);
  assert.equal(await ada.isDisabled("#healthActivityForm button[type=submit]"), true);
  await ada.click("#healthNextDay");

  // --- Ben sees nothing until Ada shares; then only what she shared.
  const ben = await open(browser, BEN);
  const adaCardForBen = () => ben.locator("#healthMembers .health-card:not(.mine)").innerText();
  assert.match(await adaCardForBen(), /keeps food and energy private/);
  await ada.click("#healthTabProfile");
  await ada.check("#shareSummary");
  await ada.waitForFunction(() => document.querySelector("#healthSharingStatus")?.textContent.includes("totals"));
  await ben.evaluate(() => loadHealth());
  await ben.waitForFunction(() => !document.querySelector("#healthMembers .health-card:not(.mine)")?.textContent.includes("private"));
  assert.match(await adaCardForBen(), /680/, "totals visible after sharing");
  assert.doesNotMatch(await adaCardForBen(), /59\.4/, "weight still private");
  await ada.uncheck("#shareSummary");
  await ada.waitForFunction(() => document.querySelector("#healthSharingStatus")?.textContent.includes("private"));
  await ben.evaluate(() => loadHealth());
  await ben.waitForFunction(() => document.querySelector("#healthMembers .health-card:not(.mine)")?.textContent.includes("private"));

  // --- Phone: nothing overflows on any tab.
  const phone = await open(browser, ADA, true);
  for (const tab of ["Today", "Food", "Trends", "Profile"]) {
    await phone.click(`#healthTab${tab}`);
    await phone.waitForTimeout(150);
    await noOverflow(phone, `phone ${tab}`);
  }
  await phone.click("#healthTabToday");
  await phone.screenshot({ path: path.join(shots, "health-today-phone.png"), fullPage: true });
  await phone.click("#healthTabFood");
  await phone.screenshot({ path: path.join(shots, "health-food-phone.png"), fullPage: true });

  // --- Food bot: consent first, then a single-use code; a confirmed bot
  // estimate shows up in the food list marked as an AI estimate.
  await ada.click("#healthTabFood");
  await ada.waitForFunction(() => document.querySelector("#foodBotState")?.textContent.includes("Not linked"));
  await ada.click("#foodBotLinkButton");
  await ada.waitForSelector(".toast-error:has-text('tick the box')");
  assert.equal(await ada.isHidden("#foodBotCodeBox"), true, "no code without consent");
  await ada.check("#foodBotAgree");
  await ada.click("#foodBotLinkButton");
  await ada.waitForSelector("#foodBotCodeBox:not([hidden])");
  const tgId = 700000 + Math.floor(Math.random() * 1e8); // the test database is shared between runs
  const linkCode = (await ada.textContent("#foodBotCode")).replace("/start ", "").trim();
  assert.match(linkCode, /^[A-Z2-9]{8}$/);
  await h.rpc("nb_link_account", { p_code: linkCode, p_telegram_user_id: tgId, p_username: "ada_tg", p_first_name: "Ada" });
  const botDraft = await h.rpc("nb_create_draft", {
    p_telegram_user_id: tgId, p_chat_id: tgId, p_chat_type: "private", p_message_id: 1, p_source_key: `web-test:${run}`,
    p_source: "photo", p_file_id: "f", p_caption: null, p_items: [{ name: "Roti prata", calories: 330, protein_g: 7 }],
    p_meal: "breakfast", p_confidence: "medium", p_notes: null, p_eaten_at: new Date().toISOString(),
  });
  await h.rpc("nb_confirm_draft", { p_draft_id: botDraft.id, p_telegram_user_id: tgId });
  await ada.evaluate(() => loadHealth());
  await ada.waitForFunction(() => document.querySelector("#foodBotState")?.textContent.includes("@ada_tg"));
  assert.equal(await ada.isVisible("#foodBotUnlinkButton"), true);
  await ada.waitForSelector("#foodList :text('Roti prata')");
  assert.match(await ada.locator("#foodList li.food-entry", { hasText: "Roti prata" }).innerText(), /estimate/i, "bot meals are marked as estimates");
  await noOverflow(ada, "food bot card");

  // Delete my health data.
  await ada.click("#healthTabProfile");
  ada.on("dialog", (d) => d.accept());
  await ada.fill("#healthDeleteConfirm", "DELETE");
  await ada.click(".danger-zone button[type=submit]");
  await ada.waitForSelector(".toast-good:has-text('deleted')");
  assert.equal((await h.webRpc(ADA, "get_my_health")).profile, null);

  for (const p of [ada, ben, phone]) assert.deepEqual(p.errors, [], "no page errors");
  console.log("PASS: health page — profile/targets, overrides, meals, water/weight/activity, privacy, missing days, food bot linking, phone layout");
} finally {
  await browser?.close();
  await backend.close?.();
  await h.end();
}
