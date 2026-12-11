// Browser test of the Exercise page against the REAL local test database:
// the page's RPCs are forwarded to Postgres as the signed-in user, and
// Telegram check-ins come from the real bot handler with a mock Telegram.
// Run after supabase/tests/run.sh:   npm run test:exercise-web
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness, createMockTelegram, tgUser, dm, group, message, update } from "../telegram/harness.mjs";
import { createBot } from "../../supabase/functions/_shared/telegram-bot.mjs";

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
const telegram = createMockTelegram();
const bot = createBot({ rpc: h.rpc, telegram, botUsername: "BaobaoBot" });
const alice = tgUser(6001, "Alice", "alice_tg");
const andy = tgUser(6002, "Andy", "andy_tg");
const groupChat = group(-6000, "Our little gym");

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

async function openAs(browser, email, viewport) {
  const context = await browser.newContext(viewport ? { viewport, isMobile: true, hasTouch: true } : {});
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
  return { page, errors };
}

const exTab = (page, tab) => page.click(`[data-inner-tabs="exercise"] [data-tab="${tab}"]`);
const boardText = (page, name) => page.locator(".exercise-board", { hasText: name }).innerText();

let browser;
try {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/index.html`;

  // Couple + exercises (website RPCs), Telegram links and a group check-in (bot)
  await h.webRpc("pw-alice@t", "create_couple", { p_name: "Web", p_timezone: "Asia/Singapore", p_display_name: "Alice" });
  const token = (await h.asUser("pw-alice@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("pw-andy@t", "accept_couple_invite", { p_token: token, p_display_name: "Andy" });
  await h.webRpc("pw-alice@t", "add_my_exercise", { p_name: "Sit-ups", p_daily_target: 20 });
  await h.webRpc("pw-andy@t", "add_my_exercise", { p_name: "Push-ups", p_daily_target: 10 });
  const andyCode = (await h.webRpc("pw-andy@t", "create_telegram_link_code", { p_purpose: "account" })).code;
  await bot.handleUpdate(update({ message: message({ from: andy, chat: dm(andy), text: `/start ${andyCode}` }) }));
  const groupCode = (await h.webRpc("pw-andy@t", "create_telegram_link_code", { p_purpose: "group" })).code;
  await bot.handleUpdate(update({ message: message({ from: andy, chat: groupChat, text: `/linkgroup ${groupCode}` }) }));

  browser = await chromium.launch();
  const a = await openAs(browser, "pw-alice@t");
  a.page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "10" : undefined));
  await a.page.goto(base);
  await a.page.waitForSelector("#page5.active");
  await navTo(a.page, 7);
  await a.page.waitForSelector(".exercise-board");
  assert.match(await boardText(a.page, "Alice"), /Sit-ups\s+20 to go/);
  assert.match(await boardText(a.page, "Andy"), /Push-ups\s+10 to go/);
  assert.match(await boardText(a.page, "Andy"), /Telegram linked/);
  assert.match(await a.page.textContent("#telegramGroupState"), /Our little gym/);

  // Today's goals come first; Telegram linking lives in the Settings tab.
  assert.equal(await a.page.getAttribute("#exerciseTabToday", "aria-selected"), "true");
  assert.equal(await a.page.isVisible("#telegramLinkButton"), false);
  // Link Alice's Telegram from the page, then send the shown code to the bot
  await exTab(a.page, "settings");
  await a.page.click("#telegramLinkButton");
  await a.page.waitForFunction(() => document.getElementById("telegramCode").textContent.trim().length > 0);
  const shown = (await a.page.textContent("#telegramCode")).trim();
  assert.match(shown, /^\/link [A-HJ-NP-Z2-9]{8}$/);
  await bot.handleUpdate(update({ message: message({ from: alice, chat: dm(alice), text: shown }) }));
  assert.match(telegram.lastText(), /Linked! Hi Alice/);

  // Group check-in: video + reply /log situps 15
  const video = message({ from: alice, chat: groupChat, video: true });
  await bot.handleUpdate(update({ message: video }));
  await bot.handleUpdate(update({ message: message({ from: alice, chat: groupChat, text: "/log situps 15", reply_to_message: video }) }));

  await a.page.click("#page7 >> text=↻ Refresh");
  await a.page.waitForFunction(() => document.querySelector("#telegramAccountState").textContent.includes("@alice_tg"));
  await exTab(a.page, "today");
  // Recent check-ins are folded; opening them stays open across refreshes.
  await a.page.locator(".exercise-board.mine .exercise-recent summary").click();
  let board = await boardText(a.page, "Alice");
  assert.match(board, /\d+%\s+of today's goal/);
  assert.match(board, /Sit-ups\s+5 to go/);
  assert.match(board, /15 Sit-ups\s+🎥/);
  assert.match(board, /group/);

  // Log on the website; a double submit counts once
  await a.page.fill("#webLogReps", "3");
  await a.page.evaluate(() => {
    const form = document.getElementById("webLogForm");
    form.requestSubmit(); form.requestSubmit();
  });
  await a.page.waitForFunction(() => document.querySelector(".exercise-board")?.innerText.includes("2 to go"));
  await a.page.waitForTimeout(300);
  const { rows } = await h.pool.query("select count(*)::int n from public.exercise_logs where source = 'web' and user_id = $1", [await h.user("pw-alice@t")]);
  assert.equal(rows[0].n, 1, "double submit is one log");

  // Fix the Telegram check-in 15 → 10: 20 - (10 + 3) = 7
  await a.page.locator(".exercise-log", { hasText: "15 Sit-ups" }).getByRole("button", { name: /Fix/ }).click();
  await a.page.waitForFunction(() => document.querySelector(".exercise-board")?.innerText.includes("7 to go"));
  assert.match(await boardText(a.page, "Alice"), /corrected/);

  // Add a custom exercise and change a target (applies tomorrow)
  await exTab(a.page, "settings");
  await a.page.selectOption("#addExercisePreset", "__custom");
  await a.page.fill("#addExerciseCustom", "Squats");
  await a.page.fill("#addExerciseTarget", "25");
  await a.page.click("#addExerciseForm button[type=submit]");
  await a.page.waitForFunction(() => document.querySelector(".exercise-board")?.innerText.includes("Squats"));
  const sitTarget = a.page.locator(".my-exercise", { hasText: "Sit-ups" });
  await sitTarget.locator("input").fill("30");
  await sitTarget.getByRole("button", { name: "Save" }).click();
  // Sit-ups was added today, so fixing its target applies today (no history
  // yet). Changes to older exercises start tomorrow (covered in the SQL tests).
  await a.page.waitForFunction(() => document.getElementById("exerciseStatus").textContent.includes("from today"));
  await exTab(a.page, "today");
  assert.match(await boardText(a.page, "Alice"), /Sit-ups\s+17 to go/, "30 target - 13 done");
  await exTab(a.page, "settings");

  // Reminder settings
  await a.page.fill("#reminderTime", "07:15");
  await a.page.selectOption("#reminderDestination", "group");
  await a.page.click("#reminderForm button[type=submit]");
  await a.page.waitForFunction(() => document.getElementById("exerciseStatus").textContent.includes("Reminder saved"));
  const reminder = await h.pool.query("select remind_at::text, destination from public.exercise_reminders where user_id = $1", [await h.user("pw-alice@t")]);
  assert.deepEqual(reminder.rows[0], { remind_at: "07:15:00", destination: "group" });

  // Andy sees Alice's records but cannot fix them
  const b = await openAs(browser, "pw-andy@t", { width: 375, height: 780 });
  await b.page.goto(base);
  await b.page.waitForSelector("#page5.active");
  assert.match(await b.page.textContent("#homeExerciseRemaining"), /^10$/);
  await b.page.click("#mobileMenuButton");
  await navTo(b.page, 7);
  await b.page.waitForSelector(".exercise-board");
  await b.page.waitForTimeout(400);
  assert.match(await boardText(b.page, "Alice"), /Sit-ups\s+17 to go/);
  assert.equal(await b.page.locator(".exercise-board", { hasText: "Alice (you)" }).count(), 0);
  assert.equal(await b.page.locator(".exercise-board", { hasText: "Alice" }).getByRole("button", { name: /Fix|Remove/ }).count(), 0,
    "no correction buttons on the partner's check-ins");
  assert.ok(await b.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  await b.page.screenshot({ path: path.join(shots, "phase2-exercise-phone.png"), fullPage: true });
  await a.page.setViewportSize({ width: 1280, height: 900 });
  await a.page.screenshot({ path: path.join(shots, "phase2-exercise-desktop.png"), fullPage: true });

  assert.deepEqual([...a.errors, ...b.errors], [], "no page errors");
  await browser.close();
  console.log("PASS: exercise page — balances from Telegram + web, link code flow, double-submit, correction recalculation, same-day target fix, reminder settings, partner read-only, phone layout");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
  await h.end();
}
