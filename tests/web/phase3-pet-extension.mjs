// End-to-end: the website's Pet page and the REAL Xiaobaobao extension
// (loaded unpacked in Chromium) syncing through the real pet-sync handler and
// the local test database. The extension copy used here only has its sync
// endpoint pointed at a local test server (127.0.0.1:43187, already allowed by
// its CSP for local AI); nothing else is changed.
//   npm run test:pet-web   (after supabase/tests/run.sh)
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createHarness } from "../telegram/harness.mjs";
import { createPetSyncHandler } from "../../supabase/functions/_shared/pet-sync.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.env.SCREENSHOT_DIR || os.tmpdir();
const h = createHarness();
const handler = createPetSyncHandler({
  rpc: h.rpc,
  authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null),
  log: { error() {} },
});

// Website static server
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png" };
const site = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

// Local stand-in for https://<project>.supabase.co/functions/v1/pet-sync
let syncOnline = true;
const syncServer = http.createServer(async (req, res) => {
  if (!syncOnline) { req.socket.destroy(); return; }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const response = await handler(new Request(`http://127.0.0.1:43187${req.url}`, {
    method: req.method, headers: req.headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
  }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});

function prepareExtension() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xbb-ext-"));
  fs.cpSync(path.join(root, "extension"), dir, { recursive: true });
  const settings = path.join(dir, "settings.js");
  fs.writeFileSync(settings, fs.readFileSync(settings, "utf8")
    .replace(/endpoint:'[^']+'/, "endpoint:'http://127.0.0.1:43187/pet-sync'"));
  return dir;
}

async function wireWebsite(context, email) {
  await context.route("https://cdn.jsdelivr.net/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(root, "tests/web/mock-supabase.js"), "utf8") }));
  await context.exposeBinding("__dbRpc", async (_s, userEmail, name, args) => {
    try { return { data: await h.webRpc(userEmail, name, args), error: null }; }
    catch (error) { return { data: null, error: { message: error.message, hint: error.hint ?? null } }; }
  });
  await context.exposeBinding("__fnInvoke", async (_s, userEmail, name, body) => {
    const response = await handler(new Request(`https://x/functions/v1/${name}`, {
      method: "POST", headers: { authorization: `Bearer jwt:${userEmail}`, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    const data = await response.json();
    return response.ok ? { data, error: null } : { data: null, error: { message: data.error, name: "FunctionsHttpError" } };
  });
  await context.addInitScript((e) => {
    if (!location.href.startsWith("http")) return;
    localStorage.setItem("mockdb", JSON.stringify({ users: {}, session: { user: { id: "mock", email: e } }, profiles: {}, couples: {},
      members: [], invites: [], songs: [], diary_entries: [], memories: [], monthly_videos: [], uploads: [] }));
  }, email);
}

async function openPetPage(page, base) {
  await page.goto(base);
  await page.waitForSelector("#page5.active");
  await page.evaluate(() => goTo(8));
  await page.waitForFunction(() => !document.getElementById("petAdopt").hidden || !document.getElementById("petMain").hidden);
}
const refreshWeb = async (page) => { await page.click("#page8 >> text=↻ Refresh"); await page.waitForFunction(() => document.getElementById("petStatus").textContent.includes("Up to date")); };
const petTab = (page, tab) => page.click(`[data-inner-tabs="pet"] [data-tab="${tab}"]`);
const openDevices = (page) => page.evaluate(() => { document.getElementById("petDevicesCard").open = true; });
const webSnacks = async (page) => Number((await page.textContent("#petSubtitle")).match(/(\d+) snacks/)[1]);

let context, other, browser;
try {
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  await new Promise((r, j) => syncServer.listen(43187, "127.0.0.1", r).on("error", j));
  const base = `http://127.0.0.1:${site.address().port}/index.html`;

  await h.webRpc("pia3@t", "create_couple", { p_name: "Bears", p_timezone: "Asia/Singapore", p_display_name: "Pia" });
  const invite = (await h.asUser("pia3@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("pete3@t", "accept_couple_invite", { p_token: invite, p_display_name: "Pete" });
  await h.webRpc("zed3@t", "create_couple", { p_name: "Elsewhere", p_timezone: "UTC", p_display_name: "Zed" });

  // Pia's Chrome: the real extension, with a pet she has been caring for locally.
  const extDir = prepareExtension();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "xbb-profile-"));
  context = await chromium.launchPersistentContext(profileDir, {
    headless: true, channel: "chromium", viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extId = worker.url().split("/")[2];
  await worker.evaluate(async () => {
    let p = XiaobaobaoLife.normalize(null);
    for (let i = 0; i < 7; i++) p = XiaobaobaoLife.transition(p, { type: "feed", food: "bun" }, Date.now() - (7 - i) * 120000).state;
    await chrome.storage.local.set({ companionProfile: p, accessory: "bow", position: { x: 0.25, y: 0.5 }, quiet: true });
  });
  await wireWebsite(context, "pia3@t");

  // 1. Pia signs in and opens her Pet page: no cloud pet yet.
  const web = await context.newPage();
  const errors = [];
  web.on("pageerror", (e) => errors.push(e.message));
  web.on("dialog", (d) => d.accept());
  await openPetPage(web, base);
  assert.equal(await web.isVisible("#petAdopt"), true);

  // 2. She links the extension from the Pet page.
  // The extension card starts folded under the pet.
  assert.equal(await web.isVisible("text=🔗 Link Chrome extension"), false);
  await web.click("#petDevicesCard summary");
  await web.click("text=🔗 Link Chrome extension");
  await web.waitForFunction(() => /^[A-HJ-NP-Z2-9]{8}$/.test(document.getElementById("petPairCode").textContent));
  const code = await web.textContent("#petPairCode");

  const popup = await context.newPage();
  popup.on("dialog", (d) => d.accept());
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.click('[data-panel="sync"]');
  await popup.fill("#syncCode", code);
  await popup.click("#syncPair");
  await popup.waitForSelector("#syncChoice:not([hidden])", { timeout: 8000 }).catch(async (e) => {
    throw new Error(`pairing did not finish: "${await popup.textContent("#status")}"`);
  });
  assert.match(await popup.textContent("#syncChoiceTitle"), /Bring him along/);
  await popup.screenshot({ path: path.join(shots, "phase3-popup-choice.png") });
  await popup.click("#syncChoiceA"); // Import this browser's Xiaobaobao
  await popup.waitForFunction(() => document.getElementById("syncState").textContent.startsWith("Linked · last synced"));

  // 3. The imported pet appears on the website, with his accessory.
  await refreshWeb(web);
  assert.equal(await webSnacks(web), 7, "imported snacks");
  assert.equal(await web.getAttribute('#petWardrobe button[aria-pressed="true"]', "aria-pressed"), "true");
  assert.match(await web.textContent('#petWardrobe button[aria-pressed="true"]'), /Little bow/);
  assert.match(await web.textContent("#petDevices"), /Chrome · Xiaobaobao 2\.1\.0/);

  // 4. Feed on the website → Chrome shows it.
  // Care lives in its own tab; the food chips say which is a favourite.
  assert.equal(await web.isVisible('[data-pet-action="feed"]'), false, "care is tucked into the Care tab");
  await petTab(web, "care");
  await web.click('#petFoods [data-food="burger"]');
  assert.equal(await web.getAttribute('#petFoods [data-food="burger"]', "aria-checked"), "true");
  assert.match(await web.textContent('[data-pet-action="feed"]'), /Feed .*Burger/);
  await web.click('[data-pet-action="feed"]');
  await web.waitForFunction(() => /His favourite|Snack time/.test(document.getElementById("petCareFeedback").textContent));
  assert.match(await web.textContent("#petCareFeedback"), /(Energy|Happiness|Friendship) \+\d+/, "feeding shows what changed");
  assert.equal(await webSnacks(web), 8);
  await popup.click('[data-panel="pet"]');
  await popup.click("#refreshState");
  await popup.waitForTimeout(300);
  const chromeSnacks = () => popup.evaluate(async () => (await chrome.storage.local.get("companionProfile")).companionProfile.snacks);
  assert.equal(await chromeSnacks(), 8, "website feeding shows in Chrome");

  // 5. Feed in Chrome → the website shows it.
  const fed = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "xb-life", action: "feed", food: "onigiri" }));
  assert.equal(fed.ok, true);
  await popup.waitForTimeout(500);
  await refreshWeb(web);
  assert.equal(await webSnacks(web), 9, "Chrome feeding shows on the website");

  // Wardrobe from the extension popup follows him to the website.
  await popup.click('[data-panel="wardrobe"]');
  await popup.click('[data-accessory="headphones"]');
  await popup.waitForTimeout(500);
  await refreshWeb(web);
  assert.match(await web.textContent('#petWardrobe button[aria-pressed="true"]'), /Headphones/);

  // 6. Offline in Chrome: care is kept and synced once when back.
  syncOnline = false;
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "xb-life", action: "feed", food: "apple" }));
  await popup.click('[data-panel="sync"]');
  await popup.waitForTimeout(300);
  const pending = await popup.evaluate(async () => (await chrome.storage.local.get("cloudQueue")).cloudQueue.length);
  assert.equal(pending, 1, "one action waiting while offline");
  assert.equal(await chromeSnacks(), 10, "applied locally straight away");
  syncOnline = true;
  await popup.click("#syncNow");
  await popup.waitForFunction(() => /Synced/.test(document.getElementById("status").textContent));
  await popup.click("#syncNow"); // a second sync must not count it again
  await popup.waitForTimeout(300);
  await refreshWeb(web);
  assert.equal(await webSnacks(web), 10, "offline feeding counted once");

  // Website care actions: cuddle, play, nap, wake; keepsakes and growth show.
  for (const action of ["cuddle", "play", "nap"]) {
    await web.click(`[data-pet-action="${action}"]`);
    await web.waitForFunction(() => !document.querySelector('[data-pet-action="cuddle"]').disabled);
  }
  assert.match(await web.textContent("#petMood"), /Resting/);
  await web.click('[data-pet-action="wake"]');
  await web.waitForFunction(() => !/Resting/.test(document.getElementById("petMood").textContent));
  await petTab(web, "growing");
  assert.equal(await web.isVisible("#petKeepsakes"), true);
  assert.match(await web.textContent("#petKeepsakeCount"), /\d+ of \d+/);
  assert.match(await web.textContent("#petKeepsakes"), /First snack\s*Unlocked/);
  assert.match(await web.textContent("#petKeepsakes"), /Tucked in\s*Unlocked/);
  await web.screenshot({ path: path.join(shots, "phase3-pet-desktop.png"), fullPage: false });

  // 7. Pete (partner): his own pet; sees Pia's read-only; cannot change it.
  browser = await chromium.launch();
  other = await browser.newContext({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true });
  await wireWebsite(other, "pete3@t");
  const pete = await other.newPage();
  pete.on("pageerror", (e) => errors.push(e.message));
  await openPetPage(pete, base);
  assert.match(await pete.textContent("#petPartnerText"), /10 snacks/, "Pete sees Pia's pet");
  await pete.click("text=🐻 Adopt a new Xiaobaobao");
  await pete.waitForSelector("#petMain:not([hidden])");
  assert.equal(await pete.isVisible("#petTabOverview"), true, "tabs sit near the top");
  await petTab(pete, "care");
  await pete.click('[data-pet-action="feed"]');
  await pete.waitForFunction(() => /snacks shared/.test(document.getElementById("petSubtitle").textContent) && document.getElementById("petSubtitle").textContent.includes("1 snacks"));
  await refreshWeb(web);
  assert.equal(await webSnacks(web), 10, "Pete's care never changes Pia's pet");
  assert.match(await web.textContent("#petPartnerText"), /1 snacks/, "Pia sees Pete's pet");
  assert.equal(await pete.locator("#petPartner button").count(), 0, "no controls on the partner's pet");
  assert.ok(await pete.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "Pet page fits a phone");
  await pete.screenshot({ path: path.join(shots, "phase3-pet-phone.png"), fullPage: true });

  // 8. Another couple sees none of this.
  const zedCtx = await browser.newContext();
  await wireWebsite(zedCtx, "zed3@t");
  const zed = await zedCtx.newPage();
  await openPetPage(zed, base);
  assert.equal(await zed.isVisible("#petPartner"), false);
  assert.doesNotMatch(await zed.textContent("#page8"), /Pia|Pete/);

  // 9. Revoke from the website: Chrome stops syncing and keeps its pet.
  await openDevices(web);
  await web.click('#petDevices button:has-text("Unlink")');
  await web.waitForFunction(() => /unlinked/.test(document.getElementById("petStatus").textContent));
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "xb-life", action: "cuddle" }));
  await popup.waitForTimeout(500);
  await popup.reload();
  await popup.click('[data-panel="sync"]');
  await popup.waitForFunction(() => /Not linked/.test(document.getElementById("syncState").textContent));
  assert.ok(await chromeSnacks() >= 10, "Xiaobaobao stays in Chrome");
  const localOnly = await popup.evaluate(async () => chrome.storage.local.get(["position", "quiet", "automaticOrigins"]));
  assert.deepEqual(localOnly.position, { x: 0.25, y: 0.5 }, "page position never left or changed");
  assert.equal(localOnly.quiet, true);

  assert.deepEqual(errors, [], "no page errors");
  console.log("PASS: Pet page + real Chrome extension — link from the Pet page, one-time import, feeding web→Chrome and Chrome→web, wardrobe sync, offline once-only, care/naps/keepsakes, partner separation, other couple isolated, revocation, phone layout");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await context?.close();
  await browser?.close();
  site.close();
  syncServer.close();
  await h.end();
}
