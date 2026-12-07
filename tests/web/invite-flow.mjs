// Browser test against the REAL local database: invite links.
//  - opening the link shows whose space you're joining; the link survives a
//    reload after the address bar is cleaned
//  - pasting the link on the "Your couple space" screen works
//  - a bad link explains itself instead of silently landing on Home
//  - the invite travels with the account (sign-up metadata), so it still
//    works when the confirmation email opens in another browser
//  - someone who already made their own (solo) space is offered to switch;
//    "Stay" keeps their space; switching deletes it and joins the partner
//  - your own link, or an account that already shares a space: explained
//   npm run test:invite-web   (after supabase/tests/run.sh)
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
const makeInvite = async (email) =>
  (await h.asUser(email, "select token from public.create_couple_invite(72)"))[0].token;
const spaceOf = async (email) => (await h.webRpc(email, "get_my_space", {}))?.couple?.name ?? null;

// metadata: user_metadata on the signed-in session (as Supabase keeps it).
async function open(browser, email, url, { phone = false, metadata = null, signedOut = false } = {}) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  if (signedOut) {
    await context.addInitScript(() => {
      const s = JSON.parse(localStorage.getItem("mockdb"));
      if (!sessionStorage.getItem("iv-started")) { s.session = null; sessionStorage.setItem("iv-started", "1"); }
      else s.session = JSON.parse(localStorage.getItem("iv-session") || "null");
      localStorage.setItem("mockdb", JSON.stringify(s));
    });
  }
  if (metadata) {
    await context.addInitScript((meta) => {
      const s = JSON.parse(localStorage.getItem("mockdb"));
      s.session.user.user_metadata = meta;
      localStorage.setItem("mockdb", JSON.stringify(s));
    }, metadata);
  }
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(url);
  return page;
}
const visible = (page, sel) => page.isVisible(sel);
const text = (page, sel) => page.textContent(sel);
const setupShown = (page) => page.waitForSelector("#setupScreen.active");
const inApp = (page) => page.waitForSelector("#page5.active");

let browser;
try {
  const base = await backend.listen();
  browser = await chromium.launch();

  // --- 1. Open the link: whose space, and it survives a reload. ---
  await makeSpace("iv-kai@t", "Kai", "Bears");
  let token = await makeInvite("iv-kai@t");
  const kim = await open(browser, "iv-kim@t", `${base}#invite=${token}`);
  await setupShown(kim);
  await kim.waitForFunction(() => document.getElementById("joinNote").textContent.includes("Kai"));
  assert.equal(await text(kim, "#joinNote"), "💌 You're joining Kai's space “Bears”.");
  assert.equal(await visible(kim, "#joinForm"), true);
  assert.equal(await visible(kim, "#createSpaceForm"), false);
  assert.equal(new URL(kim.url()).hash, "", "the token is cleaned out of the address bar");
  await kim.reload();
  await setupShown(kim);
  await kim.waitForFunction(() => document.getElementById("joinNote").textContent.includes("Kai"));
  assert.equal(await visible(kim, "#joinForm"), true, "still joining after a refresh");
  await kim.fill("#joinName", "Kim");
  await kim.click("#joinForm button[type=submit]");
  await inApp(kim);
  assert.equal(await spaceOf("iv-kim@t"), "Bears");
  assert.equal(await kim.evaluate(() => localStorage.getItem("baobao.pendingInvite")), null);

  // --- 2. Paste the link on the "Your couple space" screen (phone). ---
  await makeSpace("iv-ann@t", "Ann", "Otters");
  token = await makeInvite("iv-ann@t");
  const bo = await open(browser, "iv-bo@t", base, { phone: true });
  await setupShown(bo);
  assert.equal(await visible(bo, "#createSpaceForm"), true);
  assert.equal(await visible(bo, "#pasteInvite"), true);
  await bo.fill("#pasteInvite", "not a link");
  await bo.click(".paste-invite button");
  assert.match(await text(bo, "#setupStatus"), /doesn't look like an invite link/);
  await bo.fill("#pasteInvite", `Join me! ${base}#invite=${token}`);
  await bo.press("#pasteInvite", "Enter");
  await bo.waitForFunction(() => document.getElementById("joinNote").textContent.includes("Ann"));
  assert.equal(await visible(bo, "#joinForm"), true);
  await bo.screenshot({ path: path.join(shots, "invite-join-phone.png") });
  await bo.fill("#joinName", "Bo");
  await bo.click("#joinForm button[type=submit]");
  await inApp(bo);
  assert.equal(await spaceOf("iv-bo@t"), "Otters");

  // --- 3. A used / made-up link explains itself. ---
  const lee = await open(browser, "iv-lee@t", `${base}#invite=${token}`);
  await setupShown(lee);
  await lee.waitForFunction(() => document.getElementById("setupStatus").textContent.length > 0);
  assert.match(await text(lee, "#setupStatus"), /already been used/);
  assert.equal(await visible(lee, "#createSpaceForm"), true);
  assert.equal(await visible(lee, "#joinForm"), false);
  const leo = await open(browser, "iv-leo@t", `${base}#invite=${"x".repeat(32)}`);
  await setupShown(leo);
  await leo.waitForFunction(() => document.getElementById("setupStatus").textContent.length > 0);
  assert.match(await text(leo, "#setupStatus"), /isn't valid/);

  // --- 4. The invite travels with the account (email opened elsewhere). ---
  await makeSpace("iv-cat@t", "Cat", "Foxes");
  token = await makeInvite("iv-cat@t");
  const dan = await open(browser, "iv-dan@t", base, { metadata: { pending_invite: token } });
  await setupShown(dan);
  await dan.waitForFunction(() => document.getElementById("joinNote").textContent.includes("Cat"));
  await dan.fill("#joinName", "Dan");
  await dan.click("#joinForm button[type=submit]");
  await inApp(dan);
  assert.equal(await spaceOf("iv-dan@t"), "Foxes");
  const meta = await dan.evaluate(() => JSON.parse(localStorage.getItem("mockdb")).session.user.user_metadata);
  assert.equal(meta.pending_invite, null, "the account's copy is cleared after joining");

  // Sign-up itself stores the invite on the account.
  await makeSpace("iv-fay@t", "Fay", "Owls");
  const eve = await open(browser, "iv-eve@t", `${base}#invite=${await makeInvite("iv-fay@t")}`, { signedOut: true });
  await eve.waitForSelector("#authScreen.active");
  assert.equal(await visible(eve, "#authInviteNote"), true);
  await eve.click("#authTabSignUp");
  await eve.fill("#authEmail", "iv-eve2@t");
  await eve.fill("#authPassword", "secret-pass-1");
  await eve.click("#authSubmit");
  await setupShown(eve);
  const eveMeta = await eve.evaluate(() => JSON.parse(localStorage.getItem("mockdb")).users["iv-eve2@t"].meta);
  assert.match(eveMeta.pending_invite, /^[A-Za-z0-9_-]{32}$/);

  // --- 5. Already made a space alone: offered to switch. ---
  await makeSpace("iv-pat@t", "Pat", "Pandas");
  await makeSpace("iv-sam@t", "Sam", "Solo");
  token = await makeInvite("iv-pat@t");
  const sam = await open(browser, "iv-sam@t", `${base}#invite=${token}`, { phone: true });
  await setupShown(sam);
  await sam.waitForSelector("#switchForm:not([hidden])");
  assert.match(await text(sam, "#switchText"), /Pat invited you to “Pandas”.*“Solo”, with just you in it/);
  assert.equal(await visible(sam, "#switchJoin"), true);
  assert.equal(await text(sam, "#switchStay"), "Stay in “Solo”");
  await sam.screenshot({ path: path.join(shots, "invite-switch-phone.png") });
  // Stay: back to their own space, link forgotten (a reload doesn't ask again).
  await sam.click("#switchStay");
  await inApp(sam);
  await sam.reload();
  await inApp(sam);
  assert.equal(await spaceOf("iv-sam@t"), "Solo");
  // Open the link again and switch this time.
  await sam.goto(`${base}#invite=${token}`);
  await sam.waitForSelector("#switchForm:not([hidden])");
  assert.equal(await sam.inputValue("#switchName"), "Sam");
  await sam.click("#switchJoin");
  await inApp(sam);
  assert.equal(await spaceOf("iv-sam@t"), "Pandas");
  const solo = await h.pool.query("select count(*)::int as n from public.couples where name = 'Solo'");
  assert.equal(solo.rows[0].n, 0, "the solo space is deleted");
  const members = await h.webRpc("iv-pat@t", "get_my_space", {});
  assert.deepEqual(members.members.map((m) => m.display_name).sort(), ["Pat", "Sam"]);

  // --- 6. Your own link, and an account that already shares a space. ---
  const usedToken = token; // Pandas' link, used by Sam above
  await makeSpace("iv-gus@t", "Gus", "Geckos");
  const gusToken = await makeInvite("iv-gus@t");
  const gus = await open(browser, "iv-gus@t", `${base}#invite=${gusToken}`);
  await gus.waitForSelector("#switchForm:not([hidden])");
  assert.match(await text(gus, "#switchText"), /invite link for your own space/);
  assert.equal(await visible(gus, "#switchJoin"), false);
  await gus.click("#switchStay");
  await inApp(gus);

  const kai = await open(browser, "iv-kai@t", `${base}#invite=${gusToken}`);
  await kai.waitForSelector("#switchForm:not([hidden])");
  assert.match(await text(kai, "#switchText"), /already share “Bears” with someone/);
  assert.equal(await visible(kai, "#switchJoin"), false);
  await kai.click("#switchStay");
  await inApp(kai);
  // The database refuses too, whatever the page does.
  await assert.rejects(h.webRpc("iv-kai@t", "switch_to_partner_space", { p_token: gusToken, p_display_name: "Kai" }),
    /already share a space/);
  assert.equal(await spaceOf("iv-kai@t"), "Bears");
  await assert.rejects(h.webRpc("iv-gus@t", "switch_to_partner_space", { p_token: usedToken, p_display_name: "Gus" }),
    /already been used/);
  assert.equal(await spaceOf("iv-gus@t"), "Geckos", "a refused switch deletes nothing");

  for (const page of [kim, bo, lee, leo, dan, eve, sam, gus, kai]) assert.deepEqual(page.errors, []);
  console.log("PASS: invite links — whose space, survives refresh, paste box, bad links, travels with the account, switch from a solo space, own/shared-space explanations");
} finally {
  await browser?.close();
  backend.server.close();
  await h.pool.end();
}
