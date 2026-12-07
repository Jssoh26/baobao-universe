// Phase 5 browser test: the Calendar page against the real google-calendar
// handler, the local test database and a mock Google (consent screen
// intercepted). Alice uses a desktop in Singapore, Bob a phone in New York.
//   npm run test:calendar-web   (after supabase/tests/run.sh)
import { createRequire } from "node:module";
import ICAL from "ical.js";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";
import { createRealBackend } from "./real-backend.mjs";
import { createMockGoogle } from "../calendar/mock-google.mjs";
import { createMockFeeds } from "../calendar/mock-feeds.mjs";
import { createCalendarHandler } from "../../supabase/functions/_shared/google-calendar.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || os.tmpdir();
const h = createHarness();
const backend = createRealBackend(h, root);
const CALLBACK = "https://example.supabase.co/functions/v1/google-calendar/callback";
const google = createMockGoogle({ redirectUri: CALLBACK });
const feeds = createMockFeeds(google.fetch);
const BOB_LINK = "https://p42-caldav.icloud.com/published/2/BOBSECRET";
feeds.add(BOB_LINK, ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Bob's iPhone",
  "BEGIN:VEVENT", "UID:b1", "DTSTART:20261207T110000Z", "DTEND:20261207T130000Z", "SUMMARY:Bob dinner", "LOCATION:Secret place", "END:VEVENT",
  "BEGIN:VEVENT", "UID:b2", "DTSTART;VALUE=DATE:20261208", "DTEND;VALUE=DATE:20261209", "SUMMARY:Bob away", "END:VEVENT",
  "END:VCALENDAR", ""].join("\r\n"));
const NOW = Date.parse("2026-12-07T01:00:00Z"); // Mon 7 Dec, 09:00 Singapore / Sun 6 Dec 20:00 New York
let handler;

const sgt = (local) => new Date(`${local}+08:00`).toISOString();
const ev = (id, summary, start, end, extra = {}) => ({ id, summary, start: { dateTime: sgt(start) }, end: { dateTime: sgt(end) }, ...extra });
google.addAccount("alice@gmail.com", [
  { id: "alice@gmail.com", summary: "Alice", primary: true, timeZone: "Asia/Singapore", events: [
    { ...ev("standup", "Standup", "2026-12-07T09:30:00", "2026-12-07T10:00:00", { recurrence: ["RRULE:FREQ=DAILY;COUNT=5"], cancelledInstances: [2], hangoutLink: "https://meet.google.com/abc" }) },
    { id: "trip", summary: "Anniversary trip", start: { date: "2026-12-12" }, end: { date: "2026-12-14" }, location: "Bintan" },
    ev("therapy", "Therapy", "2026-12-08T18:00:00", "2026-12-08T19:00:00", { visibility: "private" }),
    ev("lunch", "Lunch with Mei", "2026-12-08T12:00:00", "2026-12-08T13:00:00", { location: "Tiong Bahru", attendees: [{ email: "mei@friends.example" }] }),
  ] },
  { id: "work@corp.example", summary: "Work", primary: false, timeZone: "America/New_York", events: [] },
]);
google.addAccount("carl@gmail.com", [{ id: "carl@gmail.com", summary: "Carl", primary: true, timeZone: "UTC", events: [] }]);

async function open(browser, email, googleEmail, { phone = false, timezoneId }) {
  const context = await browser.newContext({
    timezoneId, locale: "en-SG",
    ...(phone ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }),
  });
  await backend.wire(context, email);
  await context.exposeBinding("__fnInvoke", async (_s, userEmail, name, body) => {
    const response = await handler(new Request(`https://example.supabase.co/functions/v1/${name}`, {
      method: "POST", headers: { authorization: `Bearer jwt:${userEmail}`, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const data = await response.json();
    return response.ok ? { data, error: null } : { data: null, error: { message: data.error, name: "FunctionsHttpError" } };
  });
  // Google's consent screen: the person approves, Google redirects to our
  // callback (the real handler), which redirects back to the app. Playwright
  // doesn't re-intercept redirects, so the hop to the callback is made here.
  await context.route("https://accounts.google.com/**", async (route) => {
    const callbackUrl = google.consent(route.request().url(), googleEmail);
    const response = await handler(new Request(callbackUrl));
    await route.fulfill({ status: response.status, headers: { location: response.headers.get("location") } });
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  return page;
}

async function openCalendar(page, base) {
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(9));
  await page.waitForFunction(() => document.querySelector("#calAgenda").children.length > 0);
}
// The details listed under the month grid for one day (clicks that day).
const day = async (page, iso) => {
  await page.click(`.cal-cell[data-day="${iso}"]`);
  return page.locator("#calAgenda").innerText();
};
// The bars drawn in the month grid's week that contains `iso`.
const weekBars = (page, iso) => page.evaluate((d) => {
  const week = document.querySelector(`.cal-cell[data-day="${d}"]`).parentElement;
  return [...week.querySelectorAll(".cal-bar")].map((b) => `${b.style.gridColumn}|${b.textContent}`);
}, iso);
const showTab = async (page, tab) => {
  await page.evaluate(async (t) => { await loadCalendarEvents(); setCalendarTab(t); }, tab);
  return page.locator("#calAgenda").innerText();
};

let browser;
try {
  const base = await backend.listen();
  handler = createCalendarHandler({
    rpc: h.rpc, fetch: feeds.fetch, now: () => NOW,
    authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null),
    config: { clientId: google.clientId, clientSecret: google.clientSecret, redirectUri: CALLBACK, encryptionKey: Buffer.alloc(32, 3).toString("base64"), appUrl: base, ical: ICAL },
    log: { error() {} },
  });
  await h.webRpc("cw-alice@t", "create_couple", { p_name: "Sched", p_timezone: "Asia/Singapore", p_display_name: "Alice" });
  const invite = (await h.asUser("cw-alice@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("cw-bob@t", "accept_couple_invite", { p_token: invite, p_display_name: "Bob" });
  await h.webRpc("cw-carl@t", "create_couple", { p_name: "Other", p_timezone: "UTC", p_display_name: "Carl" });

  browser = await chromium.launch();
  const alice = await open(browser, "cw-alice@t", "alice@gmail.com", { timezoneId: "Asia/Singapore" });
  const bob = await open(browser, "cw-bob@t", "bob@gmail.com", { phone: true, timezoneId: "America/New_York" });

  // 1. Alice connects through Google's consent screen and comes back.
  await openCalendar(alice, base);
  assert.equal(await alice.isVisible("#calConnectCard"), true);
  assert.match(await alice.locator("#calAgenda").innerText(), /Connect Google Calendar/);
  await alice.click("#calConnectButton");
  await alice.waitForFunction(() => /connected/.test(document.getElementById("calStatus").textContent));
  assert.ok(!alice.url().includes("calendar="), "return fragment cleared");
  assert.equal(await alice.isChecked("#calShareToggle"), false, "sharing off by default");
  assert.equal(await alice.locator(".cal-calendar-row").count(), 2);

  // 2. My schedule: a month grid like a phone calendar, with the day's details below.
  await showTab(alice, "mine");
  assert.match(await alice.locator("#calMonthTitle").innerText(), /December 2026/);
  assert.equal(await alice.locator(".cal-cell").count(), 35, "five weeks, Sunday 29 Nov to Saturday 2 Jan");
  assert.equal(await alice.locator(".cal-cell.today").getAttribute("data-day"), "2026-12-07");
  assert.ok((await weekBars(alice, "2026-12-12")).includes("7 / 8|Anniversary trip"), "the trip starts on Saturday…");
  assert.ok((await weekBars(alice, "2026-12-13")).includes("1 / 2|Anniversary trip"), "…and carries on into Sunday's row");
  assert.equal(await alice.locator(".cal-bar.goes-on", { hasText: "Anniversary trip" }).count(), 1, "drawn as one continuing bar");
  let mine = await day(alice, "2026-12-07");
  assert.match(mine, /Monday, 7 Dec · Today[\s\S]*9:30 am – 10:00 am\s*Standup\s*↻ repeats/);
  assert.match(await day(alice, "2026-12-08"), /Tuesday, 8 Dec[\s\S]*12:00 pm – 1:00 pm\s*Lunch with Mei[\s\S]*📍 Tiong Bahru/);
  const standups = await alice.locator(".cal-bar", { hasText: "Standup" }).count();
  assert.equal(standups, 4, "5 daily instances minus the cancelled one");
  assert.doesNotMatch(await day(alice, "2026-12-09"), /Standup/, "the cancelled Wednesday stand-up is gone");
  assert.match(await day(alice, "2026-12-10"), /Standup/);
  assert.match(await day(alice, "2026-12-12"), /All day\s*Anniversary trip/);
  assert.match(await day(alice, "2026-12-13"), /All day\s*Anniversary trip/);
  await alice.click('[aria-label="Next month"]');
  await alice.waitForFunction(() => /January 2027/.test(document.getElementById("calMonthTitle").textContent));
  await alice.click(".cal-today-btn");
  await alice.waitForFunction(() => /December 2026/.test(document.getElementById("calMonthTitle").textContent));
  await alice.screenshot({ path: path.join(shots, "phase5-calendar-desktop.png") });

  // 3. Bob (not connected, phone, New York): his tab asks him to connect; Alice hasn't shared.
  await openCalendar(bob, base);
  assert.match(await showTab(bob, "mine"), /Connect Google Calendar or add your iPhone calendar link/);
  assert.match(await showTab(bob, "partner"), /Alice hasn't shared their calendar with you/);

  // 4. Alice shares (busy only by default) and previews.
  await alice.check("#calShareToggle");
  await alice.click("#calSettingsCard >> text=Save");
  await alice.waitForFunction(() => /can now see/.test(document.getElementById("calStatus").textContent));
  await alice.click("#calPreviewButton");
  await alice.waitForFunction(() => document.querySelectorAll("#calPreviewGrid .cal-bar").length > 0);
  const preview = await alice.locator("#calPreview").innerText();
  await alice.locator("#calPreview").screenshot({ path: path.join(shots, "calendar-preview-desktop.png") });
  assert.equal(await alice.locator("#calPreviewGrid .cal-week").count(), await alice.locator("#calMonthGrid .cal-week").count(), "preview is the same month calendar");
  assert.match(preview, /Busy/);
  assert.doesNotMatch(preview, /Standup|Lunch|Therapy|Tiong|Bintan|Anniversary|meet\.google/, "preview shows busy blocks only");

  // 5. Bob sees busy blocks only, rendered in New York time.
  let partner = await showTab(bob, "partner");
  assert.doesNotMatch(partner, /Standup|Lunch|Therapy|Tiong|Bintan|Anniversary|Mei/);
  assert.match(await day(bob, "2026-12-07"), /Monday, 7 Dec[\s\S]*11:00 pm – 12:00 am\s*Busy/, "Alice's 12:00–13:00 Singapore lunch is 11 pm–midnight Monday in New York");
  assert.match(await day(bob, "2026-12-12"), /Saturday, 12 Dec[\s\S]*All day\s*Busy/, "all-day block keeps its date in another time zone");
  partner = await bob.locator("#calMonthGrid").innerText();
  const raw = await bob.evaluate(() => JSON.stringify(calendarState.events.partner));
  assert.doesNotMatch(raw, /title|location|description|attendee|hangout|meet\.google|Standup|Lunch/, "nothing more arrives in the browser either");
  await bob.screenshot({ path: path.join(shots, "phase5-calendar-phone-busy.png"), fullPage: false });

  // 6. Details for her main calendar; private stays busy.
  await alice.selectOption('.cal-calendar-row[data-calendar-id="alice@gmail.com"] select', "details");
  await alice.click("#calSettingsCard >> text=Save");
  await alice.waitForFunction(() => /can now see/.test(document.getElementById("calStatus").textContent));
  await showTab(bob, "partner");
  assert.match(await day(bob, "2026-12-07"), /Lunch with Mei[\s\S]*📍 Tiong Bahru/);
  partner = await day(bob, "2026-12-08");
  assert.match(partner, /5:00 am – 6:00 am\s*Busy/, "Therapy (private) is busy-only, at 05:00 New York");
  assert.doesNotMatch(partner, /Therapy|mei@friends|meet\.google/);
  await bob.screenshot({ path: path.join(shots, "phase5-calendar-phone-details.png"), fullPage: false });
  assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  const fits = await bob.evaluate(() => [...document.querySelectorAll(".cal-schedule, .cal-item, .cal-month-card, .cal-week")].every((el) => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= window.innerWidth + 1;
  }));
  assert.ok(fits, "schedule fits a phone screen");

  // 7. Sharing off: gone on Bob's next load.
  await alice.uncheck("#calShareToggle");
  await alice.click("#calSettingsCard >> text=Save");
  await alice.waitForFunction(() => /Nothing is shared/.test(document.getElementById("calStatus").textContent));
  partner = await showTab(bob, "partner");
  assert.match(partner, /hasn't shared/);
  assert.doesNotMatch(partner + await bob.locator("#calMonthGrid").innerText(), /Busy|Lunch/);

  // 8. Share again, then disconnect: Bob loses access at once.
  await alice.check("#calShareToggle");
  await alice.click("#calSettingsCard >> text=Save");
  await alice.waitForFunction(() => /can now see/.test(document.getElementById("calStatus").textContent));
  await showTab(bob, "partner");
  assert.match(await day(bob, "2026-12-07"), /Lunch with Mei/);
  await alice.click("text=Disconnect Google Calendar");
  await alice.waitForFunction(() => /Disconnected/.test(document.getElementById("calStatus").textContent));
  assert.equal(await alice.isVisible("#calConnectCard"), true);
  partner = await showTab(bob, "partner");
  assert.match(partner, /Alice hasn't connected a calendar/);
  assert.doesNotMatch(partner + await bob.locator("#calMonthGrid").innerText(), /Busy|Lunch/);

  // 9. A second couple never sees anything of ours.
  const carl = await open(browser, "cw-carl@t", "carl@gmail.com", { timezoneId: "UTC" });
  await openCalendar(carl, base);
  assert.match(await showTab(carl, "partner"), /Your partner hasn't joined yet/);
  assert.doesNotMatch(await carl.locator("#page9").innerText(), /Alice|Bob|Lunch|Busy/);

  // 10. Bob adds his iPhone calendar by link; both share; Alice sees when they're both free.
  await alice.click("#calConnectButton");
  await alice.waitForFunction(() => /connected/.test(document.getElementById("calStatus").textContent));
  await alice.check("#calShareToggle");
  await alice.click("#calSettingsCard >> text=Save");
  await alice.waitForFunction(() => /can now see/.test(document.getElementById("calStatus").textContent));
  assert.match(await showTab(alice, "together"), /Bob hasn't connected a calendar yet/);

  await bob.fill("#calLinkUrl", BOB_LINK.replace("https://", "webcal://"));
  await bob.click("#calLinkButton");
  await bob.waitForFunction(() => /Calendar added/.test(document.getElementById("calStatus").textContent));
  assert.equal(await bob.inputValue("#calLinkUrl"), "", "the link is cleared from the page");
  assert.match(await bob.locator("#calCalendarList").innerText(), /Bob's iPhone/);
  assert.equal(await bob.isVisible("#calGoogleDisconnect"), false, "no Google to disconnect");
  assert.doesNotMatch(await bob.evaluate(() => JSON.stringify(calendarState.status)), /BOBSECRET|icloud/, "the link never comes back");
  await showTab(bob, "mine");
  assert.match(await day(bob, "2026-12-07"), /6:00 am – 8:00 am\s*Bob dinner/, "19:00 Singapore is 6 am in New York");
  assert.match(await showTab(alice, "together"), /Bob hasn't shared their calendar with you yet/);
  await bob.check("#calShareToggle");
  await bob.click("#calSettingsCard >> text=Save");
  await bob.waitForFunction(() => /can now see/.test(document.getElementById("calStatus").textContent));

  let together = await showTab(alice, "together");
  assert.equal(await alice.isVisible("#calTogetherControls"), true);
  assert.match(together, /You're both free for .* this month/);
  assert.ok((await weekBars(alice, "2026-12-09")).some((b) => b.includes("8a–11p")), "free times are bars in the month grid too");
  assert.match(together, /Monday, 7 Dec · Today[\s\S]*10:00 am – 7:00 pm\s*9 h together[\s\S]*9:00 pm – 11:00 pm\s*2 h together/,
    "around Alice's stand-up and Bob's dinner (7–9 pm), from now (9 am)");
  assert.match(together, /Tuesday, 8 Dec\s*One of you is busy all day/, "Bob's all-day event");
  assert.match(together, /Wednesday, 9 Dec\s*8:00 am – 11:00 pm\s*15 h together\s*☀️ Free all day · longest this month/);
  assert.match(together, /Saturday, 12 Dec\s*One of you is busy all day/, "Alice's all-day trip");
  assert.doesNotMatch(together, /Bob dinner|Secret place|Bob away|Standup|Lunch/, "only free times, never what fills the rest");
  await alice.selectOption("#calTogetherMin", "180");
  together = await alice.locator("#calAgenda").innerText();
  assert.doesNotMatch(together, /9:00 pm – 11:00 pm/, "a 2-hour gap is hidden with a 3-hour minimum");
  assert.equal(await alice.evaluate(() => JSON.parse(localStorage.getItem("baobao.freeTogether")).min), 180, "choice remembered");
  await alice.locator(".cal-schedule").screenshot({ path: path.join(shots, "calendar-free-together-desktop.png") });
  assert.match(await showTab(bob, "together"), /You're both free for/, "Bob sees it too, in his own time zone");
  await bob.locator(".cal-schedule").screenshot({ path: path.join(shots, "calendar-free-together-phone.png") });
  assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  const clipped = await bob.evaluate(() => freeTogetherSlots([], [], "2026-12-06", 1, { from: 8, to: 23, min: 60 }, 0,
    { start: Date.parse("2026-12-06T00:00:00Z"), end: Date.parse("2026-12-06T16:00:00Z") }));
  assert.deepEqual(clipped[0].slots.map((x) => [new Date(x.start).toISOString(), new Date(x.end).toISOString()]),
    [["2026-12-06T13:00:00.000Z", "2026-12-06T16:00:00.000Z"]], "times the server didn't read never look free (8–11 am New York)");

  assert.deepEqual([...alice.errors, ...bob.errors, ...carl.errors], [], "no page errors");
  console.log("PASS: calendar page — Google consent round trip, my schedule (recurring, cancelled instance, all-day, local times), partner not connected, sharing off by default, busy-only preview and partner view with no details, New York rendering, per-calendar details with private events busy, sharing off and disconnect remove access at once, second couple isolated, phone layout, iPhone calendar link added and shared, free-together times");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
