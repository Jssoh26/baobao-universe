// The localhost-only backend switch in supabase.js: production by default,
// a local Supabase stack only on localhost with ?backend=local&key=…, and
// never on any other host.
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const mock = fs.readFileSync(path.join(root, "tests/web/mock-supabase.js"), "utf8");
const server = http.createServer((req, res) => {
  const file = path.join(root, new URL(req.url, "http://x").pathname);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": file.endsWith(".js") ? "text/javascript" : "text/html" });
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP baobao.example.test 127.0.0.1`] });
  const context = await browser.newContext();
  await context.route("https://cdn.jsdelivr.net/**", (route) => route.fulfill({ contentType: "text/javascript", body: mock }));
  const page = await context.newPage();
  const args = async (url) => { await page.goto(url); return page.evaluate(() => window.__createClientArgs); };
  const badge = () => page.locator("text=Local backend").count();
  const prodBadge = () => page.locator("text=Production backend").count();
  const appLink = () => page.evaluate(() => redirectUrl());

  const prod = ["https://xobbrvxbbbdokvgfvsga.supabase.co", "sb_publishable_BlrpkMwbZHplsSVI0BroUw_teaFwUeF"];
  assert.deepEqual(await args(`http://127.0.0.1:${port}/index.html`), prod, "localhost defaults to production");
  assert.equal(await prodBadge(), 1, "localhost on production shows a Production backend badge");
  assert.equal(await appLink(), `http://127.0.0.1:${port}/index.html`, "links have no backend parameters on production");
  assert.deepEqual(await args(`http://127.0.0.1:${port}/index.html?backend=local&key=local-key`), ["http://127.0.0.1:54321", "local-key"], "local stack on request");
  assert.equal(await badge(), 1, "a visible badge shows the local backend");
  assert.equal(await prodBadge(), 0);
  const link = new URL(await appLink());
  assert.deepEqual([link.searchParams.get("backend"), link.searchParams.get("key"), link.searchParams.get("url")],
    ["local", "local-key", "http://127.0.0.1:54321"], "invite and sign-up links carry the local backend");
  // A partner opening that link in a separate (private) browser context lands on the local stack too.
  const partner = await browser.newContext();
  await partner.route("https://cdn.jsdelivr.net/**", (route) => route.fulfill({ contentType: "text/javascript", body: mock }));
  const partnerPage = await partner.newPage();
  await partnerPage.goto(`${link}#invite=${"t".repeat(32)}`);
  assert.deepEqual(await partnerPage.evaluate(() => window.__createClientArgs), ["http://127.0.0.1:54321", "local-key"], "partner's private window uses the local stack");
  await partner.close();
  assert.deepEqual(await args(`http://127.0.0.1:${port}/index.html`), ["http://127.0.0.1:54321", "local-key"], "remembered for the tab");
  assert.deepEqual(await args(`http://127.0.0.1:${port}/index.html?backend=production`), prod, "switch back to production");
  assert.deepEqual(await args(`http://127.0.0.1:${port}/index.html?backend=local&key=k&url=https://evil.example`), prod, "only a local URL is accepted");
  assert.deepEqual(await args(`http://baobao.example.test:${port}/index.html?backend=local&key=local-key`), prod, "ignored on any non-local host");
  assert.equal(await badge(), 0);
  assert.equal(await prodBadge(), 0, "no badge at all on the real site");
  assert.equal(await appLink(), `http://baobao.example.test:${port}/index.html`, "real-site links are unchanged");
  console.log("PASS: backend switch — production by default (red badge on localhost); local stack only on localhost with a key; links carry it to the partner; local URLs only; ignored elsewhere");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
}
