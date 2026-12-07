// Browser test against the REAL local database: the Our Space "Home-screen
// widget" card. Make a link, copy the iPhone script / Android formulas, check
// the copied link works with the real widget handler, replace it (old link
// stops), turn it off. Desktop + phone.
//   npm run test:widget-web   (after supabase/tests/run.sh)
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";
import { createRealBackend } from "./real-backend.mjs";
import { createWidgetHandler } from "../../supabase/functions/_shared/widget.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || os.tmpdir();
const h = createHarness();
const backend = createRealBackend(h, root);
// The widget function as deployed, minus calendars (covered in tests/widget).
const widget = createWidgetHandler({ rpc: h.rpc, calendarEvents: async () => ({ mine: { state: "not_connected", items: [] } }), log: { error() {} } });
const fetchWidget = async (link) => {
  const response = await widget(new Request(link));
  return { status: response.status, body: await response.json() };
};

async function open(browser, email, base, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(6));
  await page.waitForFunction(() => document.getElementById("widgetState").textContent.length > 0);
  return page;
}
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

let browser;
try {
  const base = await backend.listen();
  await h.webRpc("wc-kai@t", "create_couple", { p_name: "Bears", p_timezone: "Asia/Singapore", p_display_name: "Kai", p_together_since: "2026-01-01" });
  const invite = (await h.asUser("wc-kai@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("wc-kim@t", "accept_couple_invite", { p_token: invite, p_display_name: "Kim" });

  browser = await chromium.launch();
  const kai = await open(browser, "wc-kai@t", base);
  assert.equal(await kai.textContent("#widgetState"), "No widget link yet.");
  assert.equal(await kai.isVisible("#widgetReady"), false);
  assert.equal(await kai.isVisible("#widgetOffButton"), false);

  // Make the link: copy buttons appear, status shows it's on.
  await kai.click("#widgetMakeButton");
  await kai.waitForSelector("#widgetReady:not([hidden])");
  assert.match(await kai.textContent("#widgetState"), /Widget link on · made .* · not used by a widget yet/);
  assert.equal(await kai.isVisible("#widgetOffButton"), true);
  assert.match(await kai.textContent("#widgetMakeButton"), /Make a new link/);

  // iPhone: the script is copied with the link filled in.
  await kai.click("text=📱 Copy iPhone script");
  await kai.waitForFunction(() => document.getElementById("widgetCopyStatus").textContent.includes("Copied"));
  const script = await clipboard(kai);
  assert.ok(script.includes("new ListWidget()"), "it's the Scriptable script");
  assert.ok(!script.includes("__BAOBAO_WIDGET_LINK__"), "the placeholder is replaced");
  const link = script.match(/const LINK = "([^"]+)";/)[1];
  assert.match(link, /\/functions\/v1\/widget\?t=[0-9a-f]{48}&apikey=/);

  // The copied link works with the widget function and shows Kai's view.
  const first = await fetchWidget(link);
  assert.equal(first.status, 200);
  assert.equal(first.body.me.name, "Kai");
  assert.equal(first.body.partner.name, "Kim");
  assert.ok(first.body.days_together > 0);

  // Android: five KWGT formulas with the same link.
  await kai.click("text=🤖 Copy Android formulas");
  await kai.waitForFunction(() => document.getElementById("widgetCopyStatus").textContent.includes("5 lines"));
  const formulas = (await clipboard(kai)).split("\n");
  assert.deepEqual(formulas.map((f) => f.match(/"(\.lines\.\w+)"/)[1]), [".lines.days", ".lines.exercise", ".lines.pet", ".lines.plans", ".lines.together"]);
  assert.ok(formulas.every((f) => f.startsWith(`$wg("${link}", json, `) && f.endsWith(")$")));
  for (const key of ["days", "exercise", "pet", "plans", "together"]) assert.equal(typeof first.body.lines[key], "string", `lines.${key} exists`);

  // Raw link.
  await kai.click(".widget-raw summary");
  assert.equal(await kai.inputValue("#widgetLinkInput"), link);
  await kai.click(".widget-raw >> text=📋 Copy link");
  assert.equal(await clipboard(kai), link);
  await kai.screenshot({ path: path.join(shots, "widget-card-desktop.png"), fullPage: true });

  // After use, the card says when a widget last updated.
  await kai.reload();
  await kai.waitForSelector("#page5.active");
  await kai.evaluate(() => goTo(6));
  await kai.waitForFunction(() => /last updated a widget/.test(document.getElementById("widgetState").textContent));
  assert.equal(await kai.isVisible("#widgetReady"), false, "the link is only shown once");

  // A new link (asks first) stops the old one.
  await kai.click("#widgetMakeButton");
  await kai.waitForSelector("#widgetReady:not([hidden])");
  const newLink = await kai.inputValue("#widgetLinkInput");
  assert.notEqual(newLink, link);
  assert.equal((await fetchWidget(link)).status, 401, "the old link stops working");
  assert.equal((await fetchWidget(newLink)).status, 200);

  // Partner on a phone: their own link shows their own view.
  const kim = await open(browser, "wc-kim@t", base, true);
  assert.equal(await kim.textContent("#widgetState"), "No widget link yet.", "Kai's link is Kai's alone");
  await kim.click("#widgetMakeButton");
  await kim.waitForSelector("#widgetReady:not([hidden])");
  const kimLink = await kim.inputValue("#widgetLinkInput");
  assert.equal((await fetchWidget(kimLink)).body.me.name, "Kim");
  await kim.locator("#widgetCard").scrollIntoViewIfNeeded();
  assert.ok(await kim.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "fits a phone");
  await kim.locator("#widgetCard").screenshot({ path: path.join(shots, "widget-card-phone.png") });

  // Turn off.
  await kai.click("#widgetOffButton");
  await kai.waitForFunction(() => document.getElementById("widgetState").textContent === "No widget link yet.");
  assert.equal(await kai.isVisible("#widgetReady"), false);
  assert.equal((await fetchWidget(newLink)).status, 401, "turned off");
  assert.equal((await fetchWidget(kimLink)).status, 200, "Kim's link is unaffected");

  assert.deepEqual([...kai.errors, ...kim.errors], [], "no page errors");
  console.log("PASS: widget card — make link, copy iPhone script and Android formulas with the link filled in, copied link works and shows my own view, shown once, last-used shown, new link stops the old one, partner's own link, turn off, phone layout");
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
