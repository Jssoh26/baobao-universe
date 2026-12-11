// Responsive audit: every page and every inner tab, with collapsed sections
// opened, at 320–1440 px wide, against the REAL local test database. Fails
// if the page scrolls sideways, if anything sticks out of the screen, or if a
// form control (input, select, textarea, button) sticks out of its card.
//   npm run test:responsive-web   (after supabase/tests/run.sh)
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
const A = `ra-ann-${run}@t`;
const B = `ra-bo-${run}@t`;

const PAGES = { 5: "home", 1: "songs", 2: "diary", 3: "memories", 4: "videos", 6: "space", 7: "exercise", 8: "pet", 9: "calendar", 10: "health", 11: "fit" };
const WIDTHS = (process.env.AUDIT_WIDTHS || "320,360,390,768,1024,1440").split(",").map(Number);

async function seed() {
  await h.webRpc(A, "create_couple", { p_name: "A rather long couple name for narrow screens", p_timezone: "Asia/Singapore", p_display_name: "Annabelle-Josephine" });
  const token = (await h.asUser(A, "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc(B, "accept_couple_invite", { p_token: token, p_display_name: "Bo" });
  await h.webRpc(A, "save_my_health_profile", { p: {
    birth_date: "1992-05-01", sex: "female", height_cm: 165, weight_kg: 60, activity_level: "light", goal: "maintain",
  } });
  await h.webRpc(A, "log_my_food", { p_meal: "lunch", p_items: [{ name: "Chicken rice with extra chilli and a very long description", calories: 650, protein_g: 30 }], p_note: null, p_client_key: `${run}-f1`, p_log_date: null });
  await h.webRpc(A, "log_my_activity", { p_activity: "walk", p_unit: "minutes", p_amount: 30, p_client_key: `${run}-w1` });
  await h.webRpc(A, "add_my_exercise", { p_name: "Bulgarian split squats (each leg)", p_daily_target: 20 });
  await h.webRpc(A, "add_custom_challenge", { p_title: "Stretch before bed every single night", p_kind: "minutes", p_activity: "stretch", p_target: 10 });
  await h.webRpc(A, "create_couple_challenge", { p_title: "Walk to the hawker centre together", p_kind: "minutes", p_activity: "walk", p_mode: "together", p_target: 120, p_days: 7 });
}

async function audit(page, where) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const section = document.querySelector(".section.active");
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.closest("[hidden], .modal, .cal-bar") && getComputedStyle(el).position !== "fixed"
        && getComputedStyle(el).visibility !== "hidden";
    };
    const label = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${[...el.classList].join(".")}`;
    const offScreen = [...section.querySelectorAll("*")].filter(visible).filter((el) => {
      const r = el.getBoundingClientRect();
      // Things inside a sideways scroller (tab strips, chart scrollers) may extend past it.
      let p = el.parentElement;
      while (p && p !== section) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) {
          const pr = p.getBoundingClientRect();
          if (pr.left >= -1 && pr.right <= vw + 1) return false;
        }
        p = p.parentElement;
      }
      return r.left < -1 || r.right > vw + 1;
    }).map((el) => `${label(el)} ${Math.round(el.getBoundingClientRect().left)}→${Math.round(el.getBoundingClientRect().right)}`);
    const outOfCard = [...section.querySelectorAll("input, select, textarea, button, .upload-btn, label, summary")].filter(visible).filter((el) => {
      const card = el.closest(".home-card, .settings-card, .fit-card, form, details");
      if (!card || card === el) return false;
      const c = card.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (el.type === "checkbox" || el.type === "radio") return r.right > c.right + 1;
      return r.left < c.left - 1 || r.right > c.right + 1;
    }).map((el) => `${label(el)} in ${label(el.closest(".home-card, .settings-card, .fit-card, form, details"))}`);
    // Words cut off inside tabs and buttons.
    const clipped = [...section.querySelectorAll("[role=tab], button, .upload-btn")].filter(visible)
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${label(el)} "${el.textContent.trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    return { scroll: document.documentElement.scrollWidth, vw, offScreen: [...new Set(offScreen)].slice(0, 6), outOfCard: [...new Set(outOfCard)].slice(0, 6), clipped: [...new Set(clipped)].slice(0, 6) };
  });
}

let browser;
const problems = [];
try {
  const base = await backend.listen();
  await seed();
  browser = await chromium.launch();
  for (const width of WIDTHS) {
    const phone = width < 600;
    const context = await browser.newContext({ viewport: { width, height: Number(process.env.AUDIT_HEIGHT) || (phone ? 780 : 900) }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
    await backend.wire(context, A);
    await context.route(/youtube|ytimg|googleapis|gstatic/, (route) => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept());
    await page.goto(base);
    await page.waitForSelector("#page5.active");
    for (const [n, name] of Object.entries(PAGES)) {
      await page.evaluate((p) => goTo(Number(p)), n);
      await page.waitForTimeout(500);
      // Close a level-up celebration if one opens.
      if (await page.locator("#fitCelebrate:not([hidden])").count()) await page.click("#fitCelebrateClose");
      const tabs = await page.locator(`#page${n} [role=tab]:visible`).count();
      for (let t = 0; t < Math.max(tabs, 1); t += 1) {
        let where = `${width}px ${name}`;
        if (tabs) {
          const tab = page.locator(`#page${n} [role=tab]:visible`).nth(t);
          await tab.click();
          where += ` / ${(await tab.textContent()).trim()}`;
          await page.waitForTimeout(250);
        }
        await page.evaluate((p) => document.querySelectorAll(`#page${p} details:not([open])`).forEach((d) => { d.open = true; }), n);
        await page.waitForTimeout(100);
        const r = await audit(page, where);
        if (r.scroll > r.vw + 1) problems.push(`${where}: page scrolls sideways (${r.scroll} > ${r.vw})`);
        if (r.offScreen.length) problems.push(`${where}: off screen: ${r.offScreen.join(", ")}`);
        if (r.outOfCard.length) problems.push(`${where}: out of its card: ${r.outOfCard.join(", ")}`);
        if (r.clipped.length) problems.push(`${where}: text cut off: ${r.clipped.join(", ")}`);
        if (process.env.AUDIT_SHOTS) await page.screenshot({ path: path.join(shots, `audit-${width}-${name}-${t}.png`), fullPage: true });
      }
    }
    if (errors.length) problems.push(`${width}px: page errors: ${errors.join(" | ")}`);
    await context.close();
  }
  assert.deepEqual(problems, [], `layout problems:\n${problems.join("\n")}`);
  console.log(`PASS: responsive audit — ${Object.keys(PAGES).length} pages and their tabs, sections opened, at ${WIDTHS.join("/")} px: no sideways scroll, nothing off screen, controls inside their cards, no cut-off tab or button text`);
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  backend.close();
  await h.end();
}
