// The sidebar: Home, Pet and Calendar on their own; related pages in three
// groups that drop down (Fitness & food, Our moments, Just us). The Food
// tracker opens Health on its Food tab. Desktop and phone (menu button).
//   npm run test:nav-web   (after supabase/tests/run.sh)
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
const ME = `nav-me-${run}@t`;

async function open(browser, phone) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, ME);
  await context.route(/youtube|ytimg|googleapis|gstatic/, (route) => route.abort());
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(globalThis.BASE);
  await page.waitForSelector("#page5.active");
  return page;
}

const groups = (page) => page.$$eval(".sidebar-nav > *", (els) => els.map((el) => el.classList.contains("nav-group")
  ? { group: el.querySelector(".nav-group-toggle").textContent.trim(), open: el.querySelector(".nav-group-toggle").getAttribute("aria-expanded"),
      items: [...el.querySelectorAll(".nav-item")].map((i) => i.textContent.trim()) }
  : el.textContent.trim()));
const current = (page) => page.$eval('.nav-item[aria-current="page"]', (el) => el.textContent.trim());
const healthTab = (page) => page.$eval('[data-inner-tabs="health"] [aria-selected="true"]', (el) => el.dataset.tab);

let browser;
try {
  globalThis.BASE = await backend.listen();
  await h.webRpc(ME, "create_couple", { p_name: "Nav", p_timezone: "Asia/Singapore", p_display_name: "Mei" });
  browser = await chromium.launch();

  // --- Desktop.
  const desk = await open(browser, false);
  assert.deepEqual(await groups(desk), [
    "🏠 Home", "🐻 Pet", "📅 Calendar",
    { group: "💪 Fitness & food", open: "false", items: ["💪 Exercise", "🍽️ Food tracker", "🥗 Health", "🏆 Baobao Fit"] },
    { group: "🎞️ Our moments", open: "false", items: ["🎵 Songs", "📷 Memories", "🎥 Videos"] },
    { group: "💌 Just us", open: "false", items: ["📖 Diary", "💞 Our Space"] },
  ], "Home, Pet and Calendar stand alone; the rest are grouped and closed");
  assert.equal(await current(desk), "🏠 Home");
  assert.equal(await desk.isVisible('.nav-item[data-page="1"]'), false, "a closed group hides its pages");

  // Open a group: its pages appear; close it again.
  await desk.click("#navGroupMomentsToggle");
  assert.equal(await desk.getAttribute("#navGroupMomentsToggle", "aria-expanded"), "true");
  assert.equal(await desk.isVisible('.nav-item[data-page="1"]'), true);
  await desk.click("#navGroupMomentsToggle");
  assert.equal(await desk.isVisible('.nav-item[data-page="1"]'), false);

  // The Food tracker goes straight to Health → Food (Log a meal).
  await desk.click("#navGroupFitnessToggle");
  await desk.locator(".nav-item", { hasText: "Food tracker" }).click();
  await desk.waitForSelector("#page10.active");
  assert.equal(await healthTab(desk), "food");
  assert.equal(await desk.isVisible("#healthPanelFood"), true);
  assert.match(await desk.textContent("#healthPanelFood"), /Log a meal/);
  assert.equal(await current(desk), "🍽️ Food tracker");
  await desk.screenshot({ path: path.join(shots, "nav-food-desktop.png") });

  // Switching to another Health tab marks Health instead; Health opens on Today.
  await desk.click("#healthTabTrends");
  assert.equal(await current(desk), "🥗 Health");
  await desk.locator(".nav-item", { hasText: "Food tracker" }).click();
  assert.equal(await current(desk), "🍽️ Food tracker");
  await desk.locator(".nav-item", { hasText: "Health" }).click();
  assert.equal(await healthTab(desk), "today");
  assert.equal(await current(desk), "🥗 Health");

  // Opening a page another way (a Home tile) opens and marks its group.
  await desk.click('.nav-item[data-page="5"]');
  await desk.click("#navGroupFitnessToggle");
  assert.equal(await desk.getAttribute("#navGroupFitnessToggle", "aria-expanded"), "false");
  await desk.evaluate(() => goTo(2));
  assert.equal(await desk.getAttribute("#navGroupUsToggle", "aria-expanded"), "true");
  assert.equal(await current(desk), "📖 Diary");
  assert.equal(await desk.locator(".nav-group.has-active").count(), 1);

  // Keyboard: Enter on a group header opens it.
  await desk.focus("#navGroupMomentsToggle");
  await desk.keyboard.press("Enter");
  assert.equal(await desk.getAttribute("#navGroupMomentsToggle", "aria-expanded"), "true");

  // --- Phone: the menu button, then a group, then the Food tracker.
  const phone = await open(browser, true);
  await phone.click("#mobileMenuButton");
  await phone.waitForSelector("#sidebar.mobile-open");
  await phone.click("#navGroupFitnessToggle");
  await phone.screenshot({ path: path.join(shots, "nav-groups-phone.png") });
  const fits = await phone.evaluate(() => {
    const nav = document.querySelector(".sidebar-nav").getBoundingClientRect();
    return [...document.querySelectorAll(".sidebar-nav button")].filter((b) => b.getBoundingClientRect().width)
      .every((b) => b.getBoundingClientRect().right <= nav.right + 1 && b.getBoundingClientRect().height >= 44);
  });
  assert.ok(fits, "phone: nav buttons fit the menu and are at least 44px tall");
  await phone.locator(".nav-item", { hasText: "Food tracker" }).click();
  await phone.waitForSelector("#page10.active");
  assert.equal(await phone.isVisible("#sidebar.mobile-open"), false, "the menu closes");
  assert.equal(await healthTab(phone), "food");

  for (const p of [desk, phone]) assert.deepEqual(p.errors, [], "no page errors");
  console.log("PASS: navigation — Home/Pet/Calendar alone, three dropdown groups (open, close, keyboard, open themselves for the current page), Food tracker opens Health → Food, Health vs Food tracker marked by tab, phone menu");
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
