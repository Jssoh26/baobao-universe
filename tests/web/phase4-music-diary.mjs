// Phase 4 browser test against the REAL local database and storage policies:
// uploads, background playback across page changes, skip/mute/volume,
// per-person choices, a second couple's access, and diary entries by both
// partners on the same day with private/shared switching. Desktop + phone.
//   npm run test:music-diary-web   (after supabase/tests/run.sh)
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";
import { createRealBackend, wavTone } from "./real-backend.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

// The sidebar groups related pages: open the group first, like a person would.
async function navTo(page, n) {
  const item = page.locator(`.nav-item[data-page="${n}"]`).first();
  if (!(await item.isVisible())) await page.locator(`.nav-group:has(.nav-item[data-page="${n}"]) .nav-group-toggle`).click();
  await item.click();
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || os.tmpdir();
const h = createHarness();
const backend = createRealBackend(h, root);

async function open(browser, email, base, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, email);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  return page;
}

const nav = (page, n) => page.evaluate((p) => goTo(p), n);
const audioState = (page) => page.evaluate(() => {
  const a = document.getElementById("bgAudio");
  return { paused: a.paused, time: a.currentTime, src: a.src, muted: a.muted, volume: a.volume, title: document.getElementById("musicTitle").textContent };
});

async function upload(page, title, seconds, frequency, lyrics = "") {
  await page.click("#page1 >> text=＋ Upload Song");
  await page.fill("#songTitleInput", title);
  await page.setInputFiles("#songFileInput", { name: `${title}.wav`, mimeType: "audio/wav", buffer: wavTone(seconds, frequency) });
  if (lyrics) await page.fill("#lyricsInput", lyrics);
  await page.click("#songSaveButton");
  await page.waitForFunction((t) => [...document.querySelectorAll("#songButtons button")].some((b) => b.textContent === `🎧 ${t}`), title);
}

async function writeDiary(page, date, mood, note, share) {
  await nav(page, 2);
  await page.click("#page2 >> text=＋ Add Entry");
  await page.fill("#diaryDateInput", date);
  await page.click(`.mood[data-mood="${mood}"]`);
  await page.fill("#diaryNoteInput", note);
  if (share) await page.check("#diaryShareInput");
  await page.click("#diarySaveButton");
  await page.waitForFunction(() => !document.getElementById("diaryModal").classList.contains("active"));
}

async function openDay(page, date) {
  await nav(page, 2);
  await page.evaluate(async (d) => {
    await loadDiaryEntries();
    const [y, m] = d.split("-").map(Number);
    diaryCalendarYear = y; diaryCalendarMonth = m - 1; renderDiaryCalendar(); handleCalendarDateClick(d);
  }, date);
  return page.locator("#diaryPreviewList").innerText().catch(() => "");
}

let browser;
try {
  const base = await backend.listen();
  await h.webRpc("mia4@t", "create_couple", { p_name: "Tunes", p_timezone: "Asia/Singapore", p_display_name: "Mia" });
  const invite = (await h.asUser("mia4@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("max4@t", "accept_couple_invite", { p_token: invite, p_display_name: "Max" });
  await h.webRpc("ola4@t", "create_couple", { p_name: "Other", p_timezone: "UTC", p_display_name: "Ola" });

  browser = await chromium.launch(); // default autoplay policy: playback must follow a real click

  // ---------------------------------------------------------------- music (desktop)
  const mia = await open(browser, "mia4@t", base);
  await nav(mia, 1);
  assert.equal(await mia.isVisible("#musicBar"), false, "no player until there is something to play");
  await upload(mia, "Starry Walk", 8, 440, "la la la\nstars");
  await upload(mia, "Moon Nap", 8, 330);
  const paths = (await h.pool.query("select title, audio_path from public.songs where title in ('Starry Walk', 'Moon Nap')")).rows;
  assert.equal(paths.length, 2);
  assert.ok(paths.every((p) => /^[0-9a-f-]{36}\/music\/[0-9a-f-]{36}\.wav$/.test(p.audio_path)), "files go to the couple's private music folder");

  // Lyrics of an uploaded track; lyrics are optional.
  await mia.click('#songButtons button:has-text("Starry Walk")');
  assert.match(await mia.textContent("#lyricsContent"), /la la la/);
  await mia.click('#songButtons button:has-text("Moon Nap")');
  assert.match(await mia.textContent("#lyricsContent"), /No lyrics/);

  // Playlist: both tracks. The background-music card starts folded.
  assert.equal(await mia.isVisible('input[name="bgMode"][value="playlist"]'), false);
  await mia.click("#bgMusicCard summary");
  await mia.check('input[name="bgMode"][value="playlist"]');
  for (const box of await mia.locator('#bgTrackList input[name="bgTrack"]').all()) await box.check();
  await mia.click("text=Save my background music");
  await mia.waitForSelector("#musicBar:not([hidden])");
  let st = await audioState(mia);
  assert.equal(st.paused, true, "nothing plays until Play is pressed");
  assert.equal(st.src, "", "no audio is even requested before Play");

  await mia.click("#musicPlay");
  await mia.waitForFunction(() => { const a = document.getElementById("bgAudio"); return !a.paused && a.currentTime > 0.3; });
  const firstTitle = (await audioState(mia)).title;

  // Keeps playing across every page.
  let last = (await audioState(mia)).time;
  const src = (await audioState(mia)).src;
  for (const pageNo of [2, 7, 8, 3, 4, 6, 5, 1]) {
    await nav(mia, pageNo);
    await mia.waitForTimeout(350);
    st = await audioState(mia);
    assert.equal(st.paused, false, `still playing on page ${pageNo}`);
    assert.equal(st.src, src, "same track, not restarted");
    assert.ok(st.time > last, `time moves on page ${pageNo}`);
    last = st.time;
  }

  // Skip, mute, volume, pause.
  await mia.click("#musicSkip");
  await mia.waitForFunction((t) => document.getElementById("musicTitle").textContent !== t && !document.getElementById("bgAudio").paused, firstTitle);
  assert.match(await mia.textContent("#musicSub"), /2 of 2/);
  await mia.click("#musicMute");
  assert.equal((await audioState(mia)).muted, true);
  await mia.fill("#musicVolume", "0.3");
  st = await audioState(mia);
  assert.equal(st.volume, 0.3);
  assert.equal(st.muted, false, "raising the volume unmutes");
  await mia.click("#musicMute");
  await mia.click("#musicPlay");
  assert.equal((await audioState(mia)).paused, true, "pause");
  await mia.screenshot({ path: path.join(shots, "phase4-songs-desktop.png") });

  // Device settings remembered; playback never resumes by itself.
  await mia.reload();
  await mia.waitForSelector("#musicBar:not([hidden])");
  st = await audioState(mia);
  assert.deepEqual([st.paused, st.volume, st.muted], [true, 0.3, true], "volume/mute remembered on this device; no autoplay after reload");

  // ---------------------------------------------------------------- partner (phone)
  const max = await open(browser, "max4@t", base, true);
  await nav(max, 1);
  assert.equal(await max.isVisible("#musicBar"), false, "Max has his own (empty) background choice");
  assert.equal(await max.locator('#songButtons button:has-text("🎧")').count(), 2, "partner sees both uploaded tracks");
  await max.click("#bgMusicCard summary");
  await max.check('input[name="bgMode"][value="track"]');
  await max.check('#bgTrackList label:has-text("Starry Walk") input');
  await max.click("text=Save my background music");
  await max.click("#musicPlay");
  await max.waitForFunction(() => !document.getElementById("bgAudio").paused && document.getElementById("bgAudio").currentTime > 0.2);
  assert.match(await max.textContent("#musicSub"), /on repeat/);
  assert.equal(await max.evaluate(() => document.getElementById("bgAudio").loop), true);
  await max.evaluate(() => toggleMobileSidebar());
  await navTo(max, 2);
  await max.waitForTimeout(400);
  assert.equal((await audioState(max)).paused, false, "phone: still playing after changing page");
  for (const control of ["#musicPlay", "#musicSkip", "#musicMute", "#musicVolume"]) {
    assert.ok(await max.isVisible(control), `${control} available on a phone`);
  }
  assert.ok(await max.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  const miaPref = (await h.pool.query("select mode, cardinality(track_ids) n from public.music_preferences where user_id = $1", [await h.user("mia4@t")])).rows[0];
  assert.deepEqual(miaPref, { mode: "playlist", n: 2 }, "Max's choice did not change Mia's");

  // ---------------------------------------------------------------- second couple
  const ola = await open(browser, "ola4@t", base);
  await nav(ola, 1);
  assert.equal(await ola.locator('#songButtons button:has-text("🎧")').count(), 0, "second couple's Songs page lists none of our tracks");
  const attempt = await ola.evaluate(async (p) => {
    const one = await db.storage.from("couple-media").createSignedUrl(p, 60);
    const many = await db.storage.from("couple-media").createSignedUrls([p], 60);
    const removed = await db.storage.from("couple-media").remove([p]);
    const rows = await db.from("songs").select("*");
    return { one: one.error?.message || one.data?.signedUrl, many: many.data?.[0]?.signedUrl, removed: removed.data?.length, rows: rows.data.length };
  }, paths[0].audio_path);
  assert.equal(attempt.one, "Object not found", "no signed URL for another couple's audio");
  assert.equal(attempt.many, null);
  assert.equal(attempt.removed, 0, "cannot delete it either");
  assert.equal(backend.objects.size >= 2, true, "files still stored");
  const olaPref = await ola.evaluate(async (id) => (await db.rpc("set_my_background_music", { p_mode: "track", p_track_ids: [id] })).error?.message,
    (await h.pool.query("select id from public.songs where title = 'Starry Walk'")).rows[0].id);
  assert.match(olaPref, /Only uploaded tracks in your own library/);
  // A signed URL is a short-lived bearer link (as in Supabase); it is only ever issued to members.
  const miaUrl = await mia.evaluate(async (p) => (await db.storage.from("couple-media").createSignedUrl(p, 60)).data.signedUrl, paths[0].audio_path);
  assert.match(miaUrl, /\/__signed\/[0-9a-f]{32}$/);

  // ---------------------------------------------------------------- diary
  const day = "2026-12-15";
  await writeDiary(mia, day, "🥰 Loved", "Mia's side of the day", true);
  await writeDiary(max, day, "😊 Happy", "Max's side of the day", true);
  let seenByMax = await openDay(max, day);
  assert.match(seenByMax, /Mia/);
  assert.match(seenByMax, /Mia's side of the day/);
  assert.match(seenByMax, /Max \(you\)/);
  assert.equal(await max.locator(".diary-entry-card", { hasText: "Mia's side" }).locator("button").count(), 0,
    "no edit/delete/share buttons on the partner's entry");

  // One entry per person per day: a second one offers to update the first.
  await writeDiary(mia, day, "🤩 Excited", "Mia, updated", true);
  const miaRows = (await h.pool.query("select note, feeling from public.diary_entries where author_id = $1 and entry_date = $2", [await h.user("mia4@t"), day])).rows;
  assert.deepEqual(miaRows, [{ note: "Mia, updated", feeling: "🤩 Excited" }], "still one entry for Mia that day, now updated");

  // Emotion required.
  await nav(mia, 2);
  await mia.click("#page2 >> text=＋ Add Entry");
  await mia.fill("#diaryDateInput", "2026-12-16");
  await mia.fill("#diaryNoteInput", "no mood picked");
  await mia.click("#diarySaveButton");
  assert.equal(await mia.isVisible("#diaryModal.active"), true, "cannot save without an emotion");
  await mia.click("#diaryModal .modal-close");

  // Private by default, then shared, then private again.
  await writeDiary(mia, "2026-12-17", "😌 Peaceful", "just for me", false);
  assert.doesNotMatch(await openDay(max, "2026-12-17"), /just for me/, "new entries are private by default");
  await openDay(mia, day);
  await mia.click('.diary-entry-card:has-text("Mia, updated") >> text=🔒 Make private');
  await mia.waitForSelector('.diary-entry-card:has-text("Mia, updated") >> text=💞 Share with partner');
  seenByMax = await openDay(max, day);
  assert.doesNotMatch(seenByMax, /Mia, updated/, "switched to private: partner no longer sees it");
  assert.match(seenByMax, /Max's side/);
  await openDay(mia, day);
  await mia.click('.diary-entry-card:has-text("Mia, updated") >> text=💞 Share with partner');
  await mia.waitForSelector('.diary-entry-card:has-text("Mia, updated") >> text=🔒 Make private');
  assert.match(await openDay(max, day), /Mia, updated/, "shared again");
  assert.equal(await max.locator(".calendar-day.has-entry").count() >= 1, true);
  const fits = await max.evaluate(() => ["calendar-card", "diary-preview-panel", "music-bar"].map((c) => {
    const r = document.querySelector("." + c).getBoundingClientRect();
    return r.left >= 0 && r.right <= window.innerWidth + 1;
  }));
  assert.deepEqual(fits, [true, true, true], "calendar, entries and player fit inside a phone screen");
  await max.screenshot({ path: path.join(shots, "phase4-diary-phone.png"), fullPage: false });
  await openDay(mia, day);
  await mia.screenshot({ path: path.join(shots, "phase4-diary-desktop.png") });

  assert.doesNotMatch(await openDay(ola, day), /Mia|Max/, "second couple sees none of our diary");

  assert.deepEqual([...mia.errors, ...max.errors, ...ola.errors], [], "no page errors");
  console.log("PASS: music + diary — private uploads, optional lyrics, playlist and single-track background music, Play-only start, playback across all pages, skip/mute/volume/pause, device-local volume, per-person choice, second couple cannot list/sign/delete/use our audio, two partners' entries on one day, one entry per person per day, emotion required, private by default, private↔shared switching, desktop + phone");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
