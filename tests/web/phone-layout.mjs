// Every page on a phone and a desktop, with real content: nothing sideways
// scrolls, cards fit the screen, and photos and video thumbnails are sized
// for the screen (not huge on a phone). Screenshots go to SCREENSHOT_DIR.
//   npm run test:layout-web   (after supabase/tests/run.sh)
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

const PAGES = { 5: "home", 1: "songs", 2: "diary", 3: "memories", 4: "videos", 7: "exercise", 8: "pet", 9: "calendar", 6: "space" };
const PHOTOS = ["first date scenary.jpg", "hall_huggies.jpg", "bakwa.jpg", "dinner at tama.jpg", "first firework.jpg", "helpful baobao.jpg"];

async function seed() {
  await h.webRpc("lay-a@t", "create_couple", { p_name: "Layout", p_timezone: "Asia/Singapore", p_display_name: "Ann" });
  const couple = (await h.pool.query("select couple_id from public.couple_members where user_id = $1", [await h.user("lay-a@t")])).rows[0].couple_id;
  const by = await h.user("lay-a@t");
  for (const [i, file] of PHOTOS.entries()) {
    await h.pool.query("insert into public.memories (image_url, caption, memory_date, couple_id, created_by) values ($1, $2, $3, $4, $5)",
      [`images/${file}`, file.replace(".jpg", ""), `2026-0${(i % 9) + 1}-10`, couple, by]);
  }
  for (const [i, file] of PHOTOS.slice(0, 3).entries()) {
    await h.pool.query("insert into public.monthly_videos (title, description, month, year, drive_url, thumbnail_url, couple_id, created_by) values ($1, $2, $3, 2026, $4, $5, $6, $7)",
      [`Month ${i + 1}`, "Our month", i + 1, "https://drive.google.com/file/d/x/view", `images/${file}`, couple, by]);
  }
  for (const title of ["Starry Walk", "Our Song", "Rainy Day"]) {
    await h.pool.query("insert into public.songs (title, youtube_url, youtube_id, lyrics, couple_id, created_by) values ($1, $2, $3, $4, $5, $6)",
      [title, "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ", "la la la", couple, by]);
  }
}

async function check(browser, base, phone) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
    : { viewport: { width: 1280, height: 900 } });
  await backend.wire(context, "lay-a@t");
  await context.route(/youtube|ytimg|googleapis|gstatic/, (route) => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  // Installable app: manifest with the bear icons, and the bear as the logo.
  const app = await page.evaluate(async () => {
    const manifest = await (await fetch(document.querySelector('link[rel="manifest"]').href)).json();
    const icons = await Promise.all(manifest.icons.map(async (i) => (await fetch(i.src)).ok));
    const logo = document.querySelector(".sidebar .logo-icon img, .logo-icon img");
    return { name: manifest.short_name, display: manifest.display, icons, apple: !!document.querySelector('link[rel="apple-touch-icon"]'), logo: logo?.naturalWidth || 0 };
  });
  assert.equal(app.name, "Baobao");
  assert.equal(app.display, "standalone");
  assert.ok(app.icons.length >= 4 && app.icons.every(Boolean), "every app icon loads");
  assert.ok(app.apple && app.logo > 0, "iPhone icon tag and bear logo");
  for (const [n, name] of Object.entries(PAGES)) {
    await page.evaluate((p) => goTo(Number(p)), n);
    await page.waitForTimeout(400);
    const where = `${phone ? "phone" : "desktop"} ${name}`;
    const layout = await page.evaluate(() => {
      const vw = window.innerWidth;
      const section = document.querySelector(".section.active");
      const outside = [...section.querySelectorAll("*")].filter((el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (!r.width || style.position === "fixed" || el.closest("[hidden], .cal-bar, .modal")) return false;
        return r.left < -1 || r.right > vw + 1;
      }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${Math.round(el.getBoundingClientRect().left)}→${Math.round(el.getBoundingClientRect().right)}`);
      return { scroll: document.documentElement.scrollWidth, vw, outside };
    });
    assert.ok(layout.scroll <= layout.vw + 1, `${where}: page scrolls sideways (${layout.scroll} > ${layout.vw})`);
    assert.deepEqual(layout.outside, [], `${where}: elements stick out of the screen`);
    await page.screenshot({ path: path.join(shots, `layout-${phone ? "phone" : "desktop"}-${name}.png`), fullPage: true });
  }

  // Photos and thumbnails are proportioned for the screen.
  await page.evaluate(() => goTo(3));
  await page.waitForFunction(() => [...document.querySelectorAll("#scrapbook img")].length === 6 && [...document.querySelectorAll("#scrapbook img")].every((i) => i.complete));
  const photo = await page.evaluate(() => {
    const r = document.querySelector("#scrapbook .note").getBoundingClientRect();
    return { w: r.width, h: r.height, perRow: new Set([...document.querySelectorAll("#scrapbook .note")].map((n) => Math.round(n.getBoundingClientRect().top))).size };
  });
  if (phone) {
    assert.ok(photo.h <= 812 * 0.42, `phone memories: a photo card is ${Math.round(photo.h)}px tall (max ~40% of the screen)`);
    assert.ok(photo.w <= 375 / 2, `phone memories: two photos per row (card is ${Math.round(photo.w)}px wide)`);
  }
  await page.evaluate(() => goTo(4));
  await page.waitForSelector(".video-card");
  const video = await page.evaluate(() => document.querySelector(".video-thumb").getBoundingClientRect().height);
  if (phone) assert.ok(video <= 812 * 0.3, `phone videos: thumbnail is ${Math.round(video)}px tall`);
  assert.deepEqual(errors, [], `${phone ? "phone" : "desktop"}: no page errors`);
  await context.close();
}

let browser;
try {
  const base = await backend.listen();
  await seed();
  browser = await chromium.launch();
  await check(browser, base, true);
  await check(browser, base, false);
  console.log("PASS: layout — every page on a phone and a desktop: no sideways scrolling or cut-off cards; photos two per row and thumbnails sized for a phone; installable with the Baobao bear icon");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
