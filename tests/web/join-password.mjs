// Browser test against the REAL local database:
//  - sign-up password rules (checklist, strength, confirm) and Show/Hide
//  - joining a space by its name + a join password set in Our Space
//  - wrong tries are limited; names must be unique while joining is on
//  - someone alone in their own space can join their partner's instead
//   npm run test:join-web   (after supabase/tests/run.sh)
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

const makeSpace = (email, name, space) => h.webRpc(email, "create_couple",
  { p_name: space, p_timezone: "Asia/Singapore", p_display_name: name, p_together_since: "2026-01-01" });
const spaceOf = async (email) => (await h.webRpc(email, "get_my_space", {}))?.couple?.name ?? null;

async function open(browser, email, url, { phone = false, signedOut = false } = {}) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email, { signedOut });
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.dialogs = [];
  page.on("dialog", (d) => { page.dialogs.push(d.message()); d.accept(); });
  await page.goto(url);
  return page;
}
const text = (page, sel) => page.textContent(sel);
const statusHas = (page, sel, re) => page.waitForFunction(([s, src]) =>
  new RegExp(src).test(document.querySelector(s).textContent), [sel, re.source]);
const ourSpace = async (page) => {
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(6));
  await page.waitForFunction(() => document.getElementById("joinPwState").textContent.length > 0);
};

let browser;
try {
  const base = await backend.listen();
  browser = await chromium.launch();

  // --- 1. Sign-up password rules + Show/Hide (phone). ---
  const neo = await open(browser, "jp-neo@t", base, { phone: true, signedOut: true });
  await neo.waitForSelector("#authScreen.active");
  assert.equal(await neo.isVisible("#signupPasswordExtras"), false, "no rules while signing in");
  await neo.click("#authTabSignUp");
  assert.equal(await neo.isVisible("#pwRules"), true);
  await neo.fill("#authEmail", "jp-neo@t");
  await neo.fill("#authPassword", "abc");
  assert.deepEqual(await neo.$$eval("#pwRules li.ok", (l) => l.map((e) => e.dataset.rule)), ["lower", "personal"]);
  assert.equal(await text(neo, "#pwStrength"), "Strength: Weak");
  await neo.click("#authSubmit");
  await statusHas(neo, "#authStatus", /needs at least 8 characters, an uppercase letter, a number, a symbol/);
  // Contains the email name.
  await neo.fill("#authPassword", "Jp-neo!2026x");
  assert.equal(await neo.$eval('#pwRules li[data-rule="personal"]', (e) => e.classList.contains("ok")), false);
  // Common password.
  await neo.fill("#authPassword", "Password1!");
  assert.equal(await neo.$eval('#pwRules li[data-rule="personal"]', (e) => e.classList.contains("ok")), false);
  // Only the symbols Supabase Auth accepts count (not spaces or accents).
  await neo.fill("#authPassword", "Moonlit éTea42");
  assert.equal(await neo.$eval('#pwRules li[data-rule="symbol"]', (e) => e.classList.contains("ok")), false);
  // Supabase Auth's own refusals read plainly.
  const authErrors = await neo.evaluate(() => [
    "Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789, !@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~",
    "Password should be at least 8 characters.",
    "Password is known to be weak and easy to guess, please choose a different one."
  ].map((message) => friendlyError({ message })));
  assert.match(authErrors[0], /needs a lowercase letter, an uppercase letter, a number and a symbol/);
  assert.equal(authErrors[1], "Your password needs at least 8 characters.");
  assert.match(authErrors[2], /data leak/);
  await neo.fill("#authPassword", "Moonlit!Tea42");
  assert.equal((await neo.$$eval("#pwRules li.ok", (l) => l.length)), 6);
  assert.equal(await text(neo, "#pwStrength"), "Strength: Strong");
  await neo.fill("#authPasswordConfirm", "Moonlit!Tea4");
  assert.equal(await text(neo, "#pwMatch"), "Passwords don't match yet");
  await neo.click("#authSubmit");
  await statusHas(neo, "#authStatus", /don't match/);
  // Show / Hide.
  const toggle = "#authPassword + .pw-toggle";
  assert.equal(await neo.getAttribute("#authPassword", "type"), "password");
  await neo.click(toggle);
  assert.equal(await neo.getAttribute("#authPassword", "type"), "text");
  assert.equal(await text(neo, toggle), "Hide");
  await neo.screenshot({ path: path.join(shots, "signup-password-phone.png"), fullPage: true });
  await neo.click(toggle);
  assert.equal(await neo.getAttribute("#authPassword", "type"), "password");
  await neo.fill("#authPasswordConfirm", "Moonlit!Tea42");
  assert.equal(await text(neo, "#pwMatch"), "✓ Passwords match");
  await neo.click("#authSubmit");
  await neo.waitForSelector("#setupScreen.active");
  assert.equal(await neo.isVisible("#nameJoinForm"), true, "join-by-name offered next to create");
  await neo.screenshot({ path: path.join(shots, "setup-join-options-phone.png"), fullPage: true });

  // --- 2. Ann turns on joining by password; Kim joins by name. ---
  await makeSpace("jp-ann@t", "Ann", "Moon Base");
  const ann = await open(browser, "jp-ann@t", base);
  await ourSpace(ann);
  assert.match(await text(ann, "#joinPwState"), /^Off\. .*“Moon Base”/);
  await ann.fill("#joinPwInput", "short");
  await ann.click("#joinPwSave");
  await statusHas(ann, "#joinPwStatus", /at least 8/);
  await ann.fill("#joinPwInput", "rocket-cats-7");
  await ann.click("#joinPwSave");
  await statusHas(ann, "#joinPwState", /^On\./);
  assert.match(await text(ann, "#joinPwState"), /by Ann/);
  assert.equal(await text(ann, "#joinPwSave"), "Change password");
  assert.equal(await ann.isVisible("#joinPwOff"), true);
  const stored = await h.pool.query("select password_hash from public.couple_join_settings");
  assert.match(stored.rows[0].password_hash, /^\$2a\$10\$/, "stored as bcrypt only");
  assert.ok(!stored.rows[0].password_hash.includes("rocket"));
  // Clients can't read the table.
  await assert.rejects(h.asUser("jp-ann@t", "select * from public.couple_join_settings"), /permission denied/);

  const kim = await open(browser, "jp-kim@t", base);
  await kim.waitForSelector("#setupScreen.active");
  await kim.fill("#nameJoinSpace", "Moon Base");
  await kim.fill("#nameJoinPassword", "rocket-cats-8");
  await kim.fill("#nameJoinName", "Kim");
  await kim.click("#nameJoinForm button[type=submit]");
  await statusHas(kim, "#setupStatus", /No space matches/);
  await kim.fill("#nameJoinSpace", "Sun Base");
  await kim.fill("#nameJoinPassword", "rocket-cats-7");
  await kim.click("#nameJoinForm button[type=submit]");
  await statusHas(kim, "#setupStatus", /No space matches/);
  await kim.fill("#nameJoinSpace", "  moon   BASE ");
  await kim.click("#nameJoinForm button[type=submit]");
  await kim.waitForSelector("#page5.active");
  assert.equal(await spaceOf("jp-kim@t"), "Moon Base");
  const left = await h.pool.query("select count(*)::int n from public.couple_join_settings");
  assert.equal(left.rows[0].n, 0, "turns itself off once the space is full");
  await ann.reload();
  await ann.waitForSelector("#page5.active");
  assert.match(await text(ann, "#homeMembers"), /Kim/);

  // --- 3. Wrong tries are limited. ---
  await makeSpace("jp-gem@t", "Gem", "Star Fort");
  await h.webRpc("jp-gem@t", "set_space_join_password", { p_password: "correct-horse-1" });
  for (let i = 0; i < 5; i++) {
    const r = await h.webRpc("jp-rex@t", "join_space_with_password",
      { p_space_name: "Star Fort", p_password: `guess-${i}-xxxx`, p_display_name: "Rex" });
    assert.equal(r.status, "no_match");
  }
  const blocked = await h.webRpc("jp-rex@t", "join_space_with_password",
    { p_space_name: "Star Fort", p_password: "correct-horse-1", p_display_name: "Rex" });
  assert.equal(blocked.status, "too_many", "even the right password waits after 5 wrong tries");
  assert.equal(await spaceOf("jp-rex@t"), null);

  // --- 4. Names must be unique while joining by name is on. ---
  await makeSpace("jp-ivy@t", "Ivy", "star  fort");
  await assert.rejects(h.webRpc("jp-ivy@t", "set_space_join_password", { p_password: "another-pass-1" }),
    /already called “star  fort”/);
  await makeSpace("jp-max@t", "Max", "Comet");
  await h.webRpc("jp-max@t", "set_space_join_password", { p_password: "another-pass-2" });
  await assert.rejects(h.asUser("jp-max@t", "update public.couples set name = 'STAR FORT' where name = 'Comet'"),
    /already called/);

  // --- 5. Alone in my own space: join my partner's instead (phone). ---
  await makeSpace("jp-pat@t", "Pat", "Pandas Two");
  await h.webRpc("jp-pat@t", "set_space_join_password", { p_password: "bamboo-time-9" });
  await makeSpace("jp-sam@t", "Sam", "Solo Two");
  const sam = await open(browser, "jp-sam@t", base, { phone: true });
  await ourSpace(sam);
  await sam.click("#joinOtherPanel summary");
  await sam.fill("#joinOtherSpace", "Pandas Two");
  await sam.fill("#joinOtherPassword", "bamboo-time-9");
  await sam.screenshot({ path: path.join(shots, "join-other-phone.png") });
  await sam.click("#joinOtherForm button[type=submit]");
  await sam.waitForFunction(() => document.getElementById("homeMembers")?.textContent.includes("Pat"));
  assert.match(sam.dialogs[0], /Join “Pandas Two”\? Your own space “Solo Two”.*deleted/);
  assert.equal(await spaceOf("jp-sam@t"), "Pandas Two");
  const solo = await h.pool.query("select count(*)::int n from public.couples where name = 'Solo Two'");
  assert.equal(solo.rows[0].n, 0);

  // Shared spaces can't be left this way.
  const shared = await h.webRpc("jp-kim@t", "join_space_with_password",
    { p_space_name: "Comet", p_password: "another-pass-2", p_display_name: "Kim", p_replace_own: true });
  assert.equal(shared.status, "shared");
  assert.equal(await spaceOf("jp-kim@t"), "Moon Base");

  for (const page of [neo, ann, kim, sam]) assert.deepEqual(page.errors, []);
  console.log("PASS: passwords + joining by name — sign-up rules/strength/confirm, Show/Hide, join password set in Our Space (bcrypt, unreadable), join by name (case/space-insensitive), wrong tries limited, unique names, turns off when full, join partner's space from a solo space, shared space protected, phone layout");
} finally {
  await browser?.close();
  backend.server.close();
  await h.pool.end();
}
