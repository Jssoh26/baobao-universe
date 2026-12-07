// Browser test against the REAL local database and storage policies:
// editing and deleting memories (photos) and monthly videos. Either partner
// can edit or delete; replacing or deleting an uploaded photo also removes
// its file; another couple can't see or touch any of it. Desktop + phone.
//   npm run test:media-web   (after supabase/tests/run.sh)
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

// 1×1 PNGs in two colours, so a replaced photo is a different file.
const png = (b64) => Buffer.from(b64, "base64");
const RED = png("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==");
const BLUE = png("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

async function open(browser, email, base, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.dialogs = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => { page.dialogs.push(d.message()); d.accept(); });
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  return page;
}
const nav = (page, n) => page.evaluate((p) => goTo(p), n);
const memoryRow = async (caption) => (await h.pool.query("select * from public.memories where caption = $1", [caption])).rows[0];
const fileExists = async (name) => (await h.pool.query("select 1 from storage.objects where bucket_id = 'couple-media' and name = $1", [name])).rowCount === 1;
const card = (page, text) => page.locator(".note", { hasText: text });

let browser;
try {
  const base = await backend.listen();
  await h.webRpc("ivy@t", "create_couple", { p_name: "Bears", p_timezone: "Asia/Singapore", p_display_name: "Ivy" });
  const invite = (await h.asUser("ivy@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("ian@t", "accept_couple_invite", { p_token: invite, p_display_name: "Ian" });
  await h.webRpc("oz@t", "create_couple", { p_name: "Elsewhere", p_timezone: "UTC", p_display_name: "Oz" });

  browser = await chromium.launch();
  const ivy = await open(browser, "ivy@t", base);

  // ---------------------------------------------------------------- memories
  await nav(ivy, 3);
  await ivy.click("text=＋ Add Memory");
  await ivy.setInputFiles("#memoryFileInput", { name: "beach.png", mimeType: "image/png", buffer: RED });
  await ivy.fill("#memoryCaptionInput", "Beach day");
  await ivy.fill("#memoryDateInput", "2026-03-14");
  await ivy.fill("#memoryLocationInput", "Sentosa");
  await ivy.click("#memorySaveButton");
  await card(ivy, "Beach day").waitFor();
  const added = await memoryRow("Beach day");
  assert.ok(added.storage_path && await fileExists(added.storage_path), "photo uploaded");
  const cardText = await card(ivy, "Beach day").innerText();
  assert.match(cardText, /(14 Mar 2026|Mar 14, 2026) · Sentosa/, `date and place on the card: ${cardText}`);

  // Edit: the form opens filled in, showing the current photo.
  await card(ivy, "Beach day").getByRole("button", { name: /Edit memory/ }).click();
  assert.equal(await ivy.textContent("#memoryModalTitle"), "Edit Memory");
  assert.equal(await ivy.inputValue("#memoryCaptionInput"), "Beach day");
  assert.equal(await ivy.inputValue("#memoryDateInput"), "2026-03-14");
  assert.equal(await ivy.inputValue("#memoryLocationInput"), "Sentosa");
  assert.equal(await ivy.isVisible("#memoryPreviewImage"), true, "current photo shown");
  // Change the text and replace the photo.
  await ivy.fill("#memoryCaptionInput", "Sunset at the beach");
  await ivy.setInputFiles("#memoryFileInput", { name: "sunset.png", mimeType: "image/png", buffer: BLUE });
  await ivy.click("#memorySaveButton");
  await card(ivy, "Sunset at the beach").waitFor();
  const edited = await memoryRow("Sunset at the beach");
  assert.equal(edited.id, added.id, "same memory, edited in place");
  assert.notEqual(edited.storage_path, added.storage_path, "new photo");
  assert.equal(await fileExists(edited.storage_path), true);
  assert.equal(await fileExists(added.storage_path), false, "the replaced photo's file is removed");
  assert.equal(await ivy.locator(".note").count(), 1);

  // Add memory afterwards still starts empty (edit state cleared).
  await ivy.click("text=＋ Add Memory");
  assert.equal(await ivy.textContent("#memoryModalTitle"), "Add Memory");
  assert.equal(await ivy.inputValue("#memoryCaptionInput"), "");
  await ivy.click("#memoryModal .modal-close");

  // ---------------------------------------------------------------- partner, phone
  const ian = await open(browser, "ian@t", base, true);
  await nav(ian, 3);
  await card(ian, "Sunset at the beach").waitFor();
  // Ian edits only the place: the photo stays.
  await card(ian, "Sunset at the beach").getByRole("button", { name: /Edit memory/ }).click();
  await ian.fill("#memoryLocationInput", "Palawan Beach");
  await ian.click("#memorySaveButton");
  await ian.waitForFunction(() => document.getElementById("scrapbook").innerText.includes("Palawan Beach"));
  const partnerEdit = await memoryRow("Sunset at the beach");
  assert.equal(partnerEdit.location, "Palawan Beach");
  assert.equal(partnerEdit.storage_path, edited.storage_path, "photo unchanged when none is chosen");
  assert.equal(await fileExists(edited.storage_path), true);
  assert.ok(await ian.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "Memories fit a phone");
  await ian.screenshot({ path: path.join(shots, "media-memories-phone.png") });

  // ---------------------------------------------------------------- another couple
  const oz = await open(browser, "oz@t", base);
  await nav(oz, 3);
  await oz.waitForTimeout(400);
  assert.equal(await oz.locator(".note").count(), 0, "another couple sees no memories");
  const ozUpdate = await h.asUser("oz@t", "update public.memories set caption = 'hacked' where id = $1 returning id", [added.id]);
  assert.equal(ozUpdate.length, 0, "another couple can't edit");
  const ozDelete = await h.asUser("oz@t", "delete from public.memories where id = $1 returning id", [added.id]);
  assert.equal(ozDelete.length, 0, "another couple can't delete");
  const ozFile = await h.asUser("oz@t", "delete from storage.objects where bucket_id = 'couple-media' and name = $1 returning name", [edited.storage_path]);
  assert.equal(ozFile.length, 0, "another couple can't remove the file");

  // ---------------------------------------------------------------- delete (partner)
  await card(ian, "Sunset at the beach").getByRole("button", { name: /Delete memory/ }).click();
  await ian.waitForFunction(() => !document.getElementById("scrapbook").innerText.includes("Sunset"));
  assert.match(ian.dialogs.at(-1), /Delete "Sunset at the beach"\?/, "asks before deleting");
  assert.equal(await memoryRow("Sunset at the beach"), undefined, "memory deleted");
  assert.equal(await fileExists(edited.storage_path), false, "its file is removed too");
  await ivy.reload();
  await ivy.waitForSelector("#page5.active");
  await nav(ivy, 3);
  await ivy.waitForFunction(() => document.getElementById("scrapbook").innerText.includes("No memories yet"));

  // Cancelling the confirmation keeps it.
  await ivy.click("text=＋ Add Memory");
  await ivy.setInputFiles("#memoryFileInput", { name: "keep.png", mimeType: "image/png", buffer: RED });
  await ivy.fill("#memoryCaptionInput", "Keep me");
  await ivy.click("#memorySaveButton");
  await card(ivy, "Keep me").waitFor();
  ivy.removeAllListeners("dialog");
  ivy.once("dialog", (d) => d.dismiss());
  await card(ivy, "Keep me").getByRole("button", { name: /Delete memory/ }).click();
  await ivy.waitForTimeout(300);
  assert.ok(await memoryRow("Keep me"), "cancel keeps the memory");
  ivy.on("dialog", (d) => d.accept());

  // ---------------------------------------------------------------- videos
  await nav(ivy, 4);
  await ivy.click("#page4 .page-header .upload-btn");
  await ivy.fill("#videoTitleInput", "March vlog");
  await ivy.fill("#videoMonthInput", "3");
  await ivy.fill("#videoYearInput", "2026");
  await ivy.fill("#videoDriveInput", "https://drive.google.com/file/d/abc123/view");
  await ivy.click("#videoSaveButton");
  const videoCard = (page, text) => page.locator(".video-card", { hasText: text });
  await videoCard(ivy, "March vlog").waitFor();

  await videoCard(ivy, "March vlog").getByRole("button", { name: /Edit/ }).click();
  await ivy.fill("#videoTitleInput", "March in Japan");
  await ivy.click("#videoSaveButton");
  await videoCard(ivy, "March in Japan").waitFor();
  assert.equal((await h.pool.query("select count(*)::int n from public.monthly_videos where title like 'March%'")).rows[0].n, 1, "edited, not duplicated");

  await ian.reload();
  await ian.waitForSelector("#page5.active");
  await nav(ian, 4);
  await videoCard(ian, "March in Japan").waitFor();
  assert.ok(await ian.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "Videos fit a phone");
  await ian.screenshot({ path: path.join(shots, "media-videos-phone.png") });
  await videoCard(ian, "March in Japan").getByRole("button", { name: /Delete video/ }).click();
  await ian.waitForFunction(() => document.getElementById("videoGrid").innerText.includes("No videos uploaded yet"));
  assert.match(ian.dialogs.at(-1), /stays in Google Drive/);
  assert.equal((await h.pool.query("select count(*)::int n from public.monthly_videos where title like 'March%'")).rows[0].n, 0, "video deleted");

  assert.deepEqual([...ivy.errors, ...ian.errors, ...oz.errors], [], "no page errors");
  console.log("PASS: memories and videos — edit caption/date/place, replace photo (old file removed), partner edits and deletes, delete removes the file, cancel keeps it, other couple can't see/edit/delete, video edit and delete, phone layout");
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
