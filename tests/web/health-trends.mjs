// Browser journey for Health → Trends against the REAL local test database:
// every time range draws, missing days are grey "not logged" (never zero),
// tooltips and table views carry the numbers, the partner's trends stay
// private until shared, and nothing overflows on a phone.
//   npm run test:trends-web   (after supabase/tests/run.sh)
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
const CY = `tw-cy-${run}@t`;
const DEV = `tw-dev-${run}@t`;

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
  await page.evaluate(() => goTo(10));
  await page.waitForSelector("#healthMembers .health-card");
  await page.click("#healthTabTrends");
  return page;
}

async function noOverflow(page, label) {
  const result = await page.evaluate(() => {
    const panel = document.getElementById("healthPanelTrends");
    const p = panel.getBoundingClientRect();
    const wide = [...panel.querySelectorAll("button, select, svg, .trend-kpi, .chart-tip:not([hidden])")]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .filter((el) => el.getBoundingClientRect().right > p.right + 1 || el.getBoundingClientRect().left < p.left - 1)
      .map((el) => `${el.tagName}.${el.getAttribute("class") || ""}`);
    return { pageWide: document.scrollingElement.scrollWidth > window.innerWidth + 1, wide };
  });
  assert.equal(result.pageWide, false, `${label}: page scrolls sideways`);
  assert.deepEqual(result.wide, [], `${label}: something sticks out of the panel`);
}

const waitForRange = (page, range) =>
  page.waitForFunction((r) => trendsData?.range === r && !document.getElementById("trendsCharts").hasAttribute("aria-busy"), range);

let browser;
try {
  globalThis.BASE = await backend.listen();
  await h.webRpc(CY, "create_couple", { p_name: "Trends", p_timezone: "Asia/Singapore", p_display_name: "Cy" });
  const token = (await h.asUser(CY, "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc(DEV, "accept_couple_invite", { p_token: token, p_display_name: "Dev" });
  await h.webRpc(CY, "save_my_health_profile", { p: {
    birth_date: "1992-05-01", sex: "male", height_cm: 175, weight_kg: 72, activity_level: "light", goal: "maintain",
  } });
  const today = (await h.asUser(CY, "select public.couple_today(public.current_couple_id())::text as d"))[0].d;
  const daysAgo = (n) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  // Two logged days this week (one big), one a fortnight ago; a walk; two weigh-ins.
  await h.webRpc(CY, "log_my_food", { p_meal: "lunch", p_items: [{ name: "Noodles", calories: 900, protein_g: 30 }], p_note: null, p_client_key: `${run}-1`, p_log_date: daysAgo(1) });
  await h.webRpc(CY, "log_my_food", { p_meal: "dinner", p_items: [{ name: "Buffet", calories: 4200, protein_g: 90 }], p_note: null, p_client_key: `${run}-2`, p_log_date: daysAgo(3) });
  await h.webRpc(CY, "log_my_food", { p_meal: "lunch", p_items: [{ name: "Salad", calories: 600, protein_g: 25 }], p_note: null, p_client_key: `${run}-3`, p_log_date: daysAgo(15) });
  await h.webRpc(CY, "log_my_food", { p_meal: "breakfast", p_items: [{ name: "Oats", calories: 400, protein_g: 15 }], p_note: null, p_client_key: `${run}-4`, p_log_date: today });
  await h.webRpc(CY, "log_my_activity", { p_activity: "walk", p_unit: "minutes", p_amount: 45, p_client_key: `${run}-walk` });
  await h.webRpc(CY, "log_my_weight", { p_kg: 72.4, p_date: daysAgo(5) });
  await h.webRpc(CY, "log_my_weight", { p_kg: 71.9, p_date: daysAgo(1) });

  browser = await chromium.launch();
  const cy = await open(browser, CY);
  await waitForRange(cy, "day");

  // --- Week view: 7 days, grey stubs for days with nothing, KPIs over logged days only.
  const charts = cy.locator("#trendsCharts");
  assert.match(await cy.textContent("#trendsRangeLine"), /Daily totals/);
  const kpis = await charts.locator(".trend-kpis").innerText();
  assert.match(kpis, /3 of 7 days logged/, "logged-day count shown");
  assert.match(kpis, /1,833 kcal/, "average eaten over logged days only (900+4,200+400)/3");
  assert.match(kpis, /1 active day/);
  assert.ok(await charts.locator(".trend-missing").count() >= 4, "days without logs are grey stubs, not zero bars");
  assert.ok(await charts.locator(".chart-goal").count() > 0, "calorie target markers drawn");
  assert.match(await charts.locator(".chart-legend").first().innerText(), /Not logged/);
  assert.match(await charts.innerText(), /Days on target/);
  assert.match(await charts.innerText(), /Weight/);

  await charts.screenshot({ path: path.join(shots, "health-trends-desktop.png") });

  // Keyboard focus shows the tooltip; missing days say so.
  const hits = charts.locator(".trend-block").first().locator(".chart-hit");
  await hits.nth(4).focus(); // 2 days ago: nothing logged
  assert.match(await charts.locator(".chart-tip:not([hidden])").first().innerText(), /Nothing logged: not zero/);
  await hits.nth(3).focus(); // 3 days ago: the buffet
  assert.match(await charts.locator(".chart-tip:not([hidden])").first().innerText(), /4,200 kcal eaten/);
  const label = await hits.nth(5).getAttribute("aria-label");
  assert.match(label, /900 kcal eaten/, "each column has a readable label for screen readers");

  // Table view has the numbers.
  await charts.locator(".chart-table summary").first().click();
  assert.match(await charts.locator(".chart-table").first().innerText(), /4,200[\s\S]*1 \/ 1/);

  // --- Every range draws.
  for (const [range, text] of [["week", /Weekly averages/], ["month", /Monthly averages/], ["year", /Yearly averages/], ["hour", /Hour by hour/]]) {
    await cy.click(`[data-trend="${range}"]`);
    await waitForRange(cy, range);
    assert.match(await cy.textContent("#trendsRangeLine"), text, `${range} label`);
    assert.equal(await cy.getAttribute(`[data-trend="${range}"]`, "aria-pressed"), "true");
  }
  assert.match(await charts.innerText(), /400 kcal[\s\S]*eaten/, "day view: today's breakfast");
  await cy.click('[data-trend="month"]');
  await waitForRange(cy, "month");
  assert.equal(await charts.locator(".trend-block").first().locator(".chart-hit").count(), 12, "12 months");

  // --- Partner: private until shared, then calories but not weight.
  const dev = await open(browser, DEV);
  await waitForRange(dev, "day");
  await dev.selectOption("#trendsPerson", { label: "Cy" });
  await dev.waitForFunction(() => trendsData && !trendsData.is_me);
  assert.match(await dev.textContent("#trendsCharts"), /Cy keeps their trends private/);
  await h.webRpc(CY, "set_my_health_sharing", { p_summary: true, p_food: false, p_weight: false, p_goals: false });
  await dev.evaluate(() => loadTrends());
  await dev.waitForFunction(() => trendsData?.visible === true);
  assert.match(await dev.locator(".trend-kpis").innerText(), /3 of 7 days logged/);
  assert.doesNotMatch(await dev.textContent("#trendsCharts"), /Weight/, "weight stays private");

  // --- Phone: nothing overflows on any range.
  const phone = await open(browser, CY, true);
  await waitForRange(phone, "day");
  await noOverflow(phone, "phone week");
  await phone.locator("#healthPanelTrends").screenshot({ path: path.join(shots, "health-trends-phone.png") });
  for (const range of ["hour", "week", "month", "year"]) {
    await phone.click(`[data-trend="${range}"]`);
    await waitForRange(phone, range);
    await noOverflow(phone, `phone ${range}`);
  }
  await phone.locator("#trendsCharts .chart-hit").first().tap();
  await noOverflow(phone, "phone tooltip");

  for (const p of [cy, dev, phone]) assert.deepEqual(p.errors, [], "no page errors");
  console.log("PASS: health trends — all ranges, missing days grey, tooltips/tables, partner privacy, phone layout");
} finally {
  await browser?.close();
  await backend.close?.();
  await h.end();
}
