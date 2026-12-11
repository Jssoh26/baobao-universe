// Browser smoke test for the Phase 1 slice (sign-in gate, couple setup,
// invite + join, protected pages, diary authorship, phone layout).
// Uses a mock Supabase client; real RLS is covered by supabase/tests.
//   node tests/web/phase1-smoke.cjs
const { chromium } = require("playwright");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

// The sidebar groups related pages: open the group first, like a person would.
async function navTo(page, n) {
  const item = page.locator(`.nav-item[data-page="${n}"]`).first();
  if (!(await item.isVisible())) await page.locator(`.nav-group:has(.nav-item[data-page="${n}"]) .nav-group-toggle`).click();
  await item.click();
}


const root = path.join(__dirname, "..", "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };

const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end();
  }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

async function newPage(browser, options = {}) {
  const context = await browser.newContext(options);
  await context.route("https://cdn.jsdelivr.net/**", route =>
    route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(__dirname, "mock-supabase.js"), "utf8") }));
  await context.route("https://www.youtube.com/**", route => route.fulfill({ body: "" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept());
  return { context, page, errors };
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();

  // --- Alice: signed out → sign in → create space → invite
  const a = await newPage(browser);
  await a.page.goto(base);
  await a.page.waitForSelector("#authScreen.active");
  assert.equal(await a.page.isVisible("#sidebar"), false, "private shell hidden while signed out");
  assert.equal(await a.page.isVisible("#page1"), false, "songs hidden while signed out");

  await a.page.fill("#authEmail", "alice@test");
  await a.page.fill("#authPassword", "wrong-password");
  await a.page.click("#authSubmit");
  await a.page.waitForFunction(() => document.querySelector("#authStatus").textContent.includes("don't match"));

  await a.page.fill("#authPassword", "password123");
  await a.page.click("#authSubmit");
  await a.page.waitForSelector("#setupScreen.active #createSpaceForm:not([hidden])");
  await a.page.fill("#setupName", "Alice");
  await a.page.fill("#setupTogetherSince", "2026-02-06");
  await a.page.click("#createSpaceForm button[type=submit]");
  await a.page.waitForSelector("#page6.active");
  assert.match(await a.page.textContent("#sidebarUser"), /Alice/);

  await a.page.click("text=Create invite link");
  const inviteLink = await a.page.inputValue("#inviteLink");
  assert.match(inviteLink, /#invite=[A-Za-z0-9_-]{20,}$/);

  // Legacy song was assigned to the first couple; lyrics are rendered as text.
  await navTo(a.page, 1);
  await a.page.click("#songButtons button");
  assert.equal(await a.page.$eval("#lyricsContent", el => el.querySelector("b")), null, "lyrics are not injected as HTML");
  assert.match(await a.page.textContent("#lyricsContent"), /<b>not bold<\/b>/);

  // Alice writes a private and a shared diary entry
  await navTo(a.page, 2);
  for (const [note, share] of [["private note", false], ["shared note", true]]) {
    await a.page.click("text=＋ Add Entry");
    await a.page.fill("#diaryDateInput", "2026-12-02");
    await a.page.click('.mood[data-mood="😊 Happy"]');
    await a.page.fill("#diaryNoteInput", note);
    if (share) await a.page.check("#diaryShareInput");
    await a.page.click("#diarySaveButton");
    await a.page.waitForFunction(n => document.querySelector("#diaryPreviewList")?.textContent.includes(n), note);
  }
  // Shared "server" data, but a fresh device with no session.
  const mockState = await a.page.evaluate(() => JSON.stringify({ ...JSON.parse(localStorage.getItem("mockdb")), session: null }));

  // --- Andy: opens invite link on another device, signs in, joins
  const b = await newPage(browser);
  await b.page.addInitScript(s => { if (!localStorage.getItem("mockdb")) localStorage.setItem("mockdb", s); }, mockState);
  await b.page.goto(inviteLink.replace(/^.*?#/, base + "#"));
  await b.page.waitForSelector("#authScreen.active");
  assert.equal(await b.page.isVisible("#authInviteNote"), true, "invite note shown on sign-in screen");
  assert.ok(!b.page.url().includes("invite="), "invite token removed from the address bar");
  await b.page.fill("#authEmail", "andy@test");
  await b.page.fill("#authPassword", "password123");
  await b.page.click("#authSubmit");
  await b.page.waitForSelector("#joinForm:not([hidden])");
  await b.page.fill("#joinName", "Andy");
  await b.page.click("#joinForm button[type=submit]");
  await b.page.waitForSelector("#page5.active");
  assert.match(await b.page.textContent("#homeMembers"), /Alice/);
  assert.match(await b.page.textContent("#homeMembers"), /Andy/);
  assert.match(await b.page.textContent("#loveDays"), /days together/);

  // Andy sees Alice's shared entry (no edit buttons) but not her private one
  await navTo(b.page, 2);
  await b.page.evaluate(() => { diaryCalendarYear = 2026; diaryCalendarMonth = 11; renderDiaryCalendar(); handleCalendarDateClick("2026-12-02"); });
  const preview = await b.page.textContent("#diaryPreviewList");
  assert.match(preview, /shared note/);
  assert.doesNotMatch(preview, /private note/);
  assert.match(preview, /Alice/);
  assert.equal(await b.page.$$eval(".diary-entry-card .entry-actions", els => els.length), 0, "no edit/delete on partner entry");
  assert.equal(await b.page.$$eval(".calendar-entry-dot.partner", els => els.length), 1, "partner entry dot on calendar");

  // Sign out clears private content and returns to the gate
  await navTo(b.page, 6);
  await b.page.click("#page6 >> text=Sign out");
  await b.page.waitForSelector("#authScreen.active");
  assert.equal(await b.page.$eval("#diaryPreviewList", el => el.innerHTML), "", "private diary cleared on sign-out");

  // --- Phone layout: no horizontal scroll on the gate, home and diary
  const p = await newPage(browser, { viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true });
  await p.page.addInitScript(s => { if (!localStorage.getItem("mockdb")) localStorage.setItem("mockdb", s); }, mockState);
  await p.page.goto(base);
  await p.page.waitForSelector("#authScreen.active");
  const noOverflow = () => p.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  assert.ok(await noOverflow(), "no horizontal scroll on sign-in (phone)");
  await p.page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR || "/tmp", "phase1-signin-phone.png") });
  await p.page.fill("#authEmail", "alice@test");
  await p.page.fill("#authPassword", "password123");
  await p.page.click("#authSubmit");
  await p.page.waitForSelector("#page5.active");
  assert.ok(await noOverflow(), "no horizontal scroll on home (phone)");
  await p.page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR || "/tmp", "phase1-home-phone.png") });
  await p.page.click("#mobileMenuButton");
  await navTo(p.page, 6);
  await p.page.waitForTimeout(400); // let the slide-out menu finish closing
  assert.ok(await noOverflow(), "no horizontal scroll on Our Space (phone)");
  await p.page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR || "/tmp", "phase1-space-phone.png"), fullPage: true });

  const allErrors = [...a.errors, ...b.errors, ...p.errors];
  assert.deepEqual(allErrors, [], "no uncaught page errors");

  await browser.close();
  server.close();
  console.log("PASS: phase 1 web smoke — sign-in gate, create space, invite + join, legacy song, lyrics escaping, diary privacy/authorship, sign-out clearing, phone layout");
})().catch(async error => {
  console.error(error);
  process.exitCode = 1;
  server.close();
  process.exit(1);
});
