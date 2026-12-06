// Calendar links (iPhone/iCloud .ics) in the google-calendar handler, against
// the local test database and a mock iCloud. Run after supabase/tests/run.sh.
import test from "node:test";
import assert from "node:assert/strict";
import ICAL from "ical.js";
import { createCalendarHandler } from "../../supabase/functions/_shared/google-calendar.mjs";
import { normalizeLinkUrl, parseFeedEvents } from "../../supabase/functions/_shared/calendar-links.mjs";
import { createHarness } from "../telegram/harness.mjs";
import { createMockGoogle } from "./mock-google.mjs";
import { createMockFeeds, SAMPLE_FEED } from "./mock-feeds.mjs";

const h = createHarness();
const REDIRECT = "https://example.supabase.co/functions/v1/google-calendar/callback";
const google = createMockGoogle({ redirectUri: REDIRECT });
const feeds = createMockFeeds(google.fetch);
const KEY = Buffer.alloc(32, 9).toString("base64");
const NOW = Date.parse("2026-12-07T00:00:00Z");
const LINK = "webcal://p123-caldav.icloud.com/published/2/SECRETTOKEN123";
const HTTPS_LINK = "https://p123-caldav.icloud.com/published/2/SECRETTOKEN123";

const handler = createCalendarHandler({
  rpc: h.rpc, fetch: feeds.fetch, now: () => NOW,
  authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null),
  config: { clientId: google.clientId, clientSecret: google.clientSecret, redirectUri: REDIRECT, encryptionKey: KEY, appUrl: "https://x/", ical: ICAL },
  log: { error: (...a) => process.env.DEBUG && console.error(...a) },
});

async function op(email, operation, body = {}) {
  const response = await handler(new Request("https://example.supabase.co/functions/v1/google-calendar", {
    method: "POST", headers: { authorization: `Bearer jwt:${email}`, "content-type": "application/json" },
    body: JSON.stringify({ op: operation, ...body }),
  }));
  const data = await response.json();
  if (!response.ok) { const e = new Error(data.error); e.status = response.status; throw e; }
  return data;
}

const sgt = (local) => new Date(`${local}+08:00`).toISOString();
const WINDOW = { from: "2026-12-07", days: 14 };
const FORBIDDEN = ["Pilates", "Dinner with Jun", "Clinic", "Dentist", "Orchard", "Bring gift", "Overseas call", "SECRETTOKEN", "icloud", "Family day", "Sleep in"];

feeds.add(HTTPS_LINK, SAMPLE_FEED);

test.after(() => h.end());

test("setup: a couple; Dee uses an iPhone calendar, Eve uses nothing yet", async () => {
  await h.webRpc("lnk-dee@t", "create_couple", { p_name: "Links", p_timezone: "Asia/Singapore", p_display_name: "Dee" });
  const invite = (await h.asUser("lnk-dee@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("lnk-eve@t", "accept_couple_invite", { p_token: invite, p_display_name: "Eve" });
  await h.webRpc("lnk-zed@t", "create_couple", { p_name: "Other", p_timezone: "Asia/Singapore", p_display_name: "Zed" });
});

test("only https/webcal links on known calendar hosts are accepted", () => {
  assert.equal(normalizeLinkUrl(LINK), HTTPS_LINK);
  assert.equal(normalizeLinkUrl("  https://calendar.google.com/calendar/ical/x/private-abc/basic.ics "), "https://calendar.google.com/calendar/ical/x/private-abc/basic.ics");
  for (const bad of ["http://p123-caldav.icloud.com/x", "https://127.0.0.1/x.ics", "https://localhost/x.ics", "https://evil.example/x.ics",
    "https://p123-caldav.icloud.com.evil.example/x", "https://user:pw@p123-caldav.icloud.com/x", "https://p1-caldav.icloud.com:8443/x",
    "file:///etc/passwd", "not a link", ""]) {
    assert.throws(() => normalizeLinkUrl(bad), undefined, bad);
  }
});

test("adding a link: checked, stored encrypted, never sent back", async () => {
  await assert.rejects(op("lnk-dee@t", "link_add", { url: "https://evil.example/cal.ics" }), /Only iCloud, Google or Outlook/);
  await assert.rejects(op("lnk-dee@t", "link_add", { url: "https://p9-caldav.icloud.com/published/2/GONE" }), /no longer works/);
  feeds.add("https://p9-caldav.icloud.com/published/2/HTML", "<html>Sign in</html>");
  await assert.rejects(op("lnk-dee@t", "link_add", { url: "https://p9-caldav.icloud.com/published/2/HTML" }), /didn't return a calendar/);
  feeds.redirect("https://p9-caldav.icloud.com/published/2/HOP", "https://evil.example/steal.ics");
  await assert.rejects(op("lnk-dee@t", "link_add", { url: "https://p9-caldav.icloud.com/published/2/HOP" }), /Only iCloud/, "redirects must stay on calendar hosts");
  assert.ok(!feeds.calls.some((u) => u.includes("evil.example")), "a disallowed host is never fetched");

  feeds.redirect("https://p9-caldav.icloud.com/published/2/MOVED", HTTPS_LINK);
  const status = await op("lnk-dee@t", "link_add", { url: LINK });
  assert.equal(status.connected, false, "no Google needed");
  assert.deepEqual(status.links.map((l) => [l.name, l.selected, l.share_mode, l.status]), [["Home", true, "busy", "active"]], "named from the feed");
  assert.equal(status.share_with_partner, false, "sharing starts off");
  assert.ok(!JSON.stringify(status).includes("SECRETTOKEN") && !JSON.stringify(status).includes("v1."), "the link never goes back to the browser");

  const row = (await h.pool.query("select url_enc from public.calendar_links where user_id = $1", [await h.user("lnk-dee@t")])).rows[0];
  assert.match(row.url_enc, /^v1\./);
  assert.ok(!row.url_enc.includes("SECRETTOKEN"), "encrypted at rest");
  for (const table of ["calendar_links", "calendar_settings", "calendar_link_cache"]) {
    await assert.rejects(h.asUser("lnk-dee@t", `select * from public.${table}`), /permission denied/, `${table} is server-only`);
  }
  await assert.rejects(h.asUser("lnk-eve@t", "select public.cal_sources($1)", [await h.user("lnk-dee@t")]), /permission denied/);

  await assert.rejects(op("lnk-dee@t", "link_add", { url: HTTPS_LINK }), /already added/);
});

test("my schedule from the link: repeats, exceptions, all-day, time zones", async () => {
  const { mine } = await op("lnk-dee@t", "events", WINDOW);
  assert.equal(mine.state, "connected");
  const pilates = mine.items.filter((e) => e.title === "Pilates");
  assert.deepEqual(pilates.map((e) => e.start), [sgt("2026-12-07T07:00:00"), sgt("2026-12-14T07:00:00")], "weekly; the 21st is outside the window");
  assert.ok(pilates.every((e) => e.recurring));
  const standups = mine.items.filter((e) => e.title.startsWith("Standup"));
  assert.deepEqual(standups.map((e) => [e.title, e.start]), [
    ["Standup", sgt("2026-12-07T09:30:00")], ["Standup", sgt("2026-12-08T09:30:00")],
    ["Standup (moved)", sgt("2026-12-10T15:00:00")], ["Standup", sgt("2026-12-11T09:30:00")],
  ], "the excluded day is gone and the moved one is at its new time");
  const family = mine.items.find((e) => e.title === "Family day");
  assert.deepEqual([family.all_day, family.start, family.end], [true, "2026-12-12", "2026-12-14"]);
  assert.equal(mine.items.find((e) => e.title === "Overseas call").start, "2026-12-09T14:00:00.000Z", "New York time without a VTIMEZONE");
  assert.equal(mine.items.find((e) => e.title === "Sleep in").start, sgt("2026-12-13T08:00:00"), "floating time uses the couple's time zone");
  assert.ok(!mine.items.some((e) => e.title === "Cancelled thing"));
  assert.ok(!mine.items.some((e) => e.title === "Last year"), "outside the window");
});

test("partner sees nothing until shared, then busy blocks only", async () => {
  assert.equal((await op("lnk-eve@t", "events", WINDOW)).partner.state, "not_sharing");
  await assert.rejects(op("lnk-eve@t", "update", { share_with_partner: true }), /Connect Google Calendar or add a calendar link/,
    "nothing to share yet");

  await op("lnk-dee@t", "update", { share_with_partner: true });
  const { partner } = await op("lnk-eve@t", "events", WINDOW);
  assert.equal(partner.state, "sharing");
  const text = JSON.stringify(partner.items);
  for (const word of FORBIDDEN) assert.ok(!text.includes(word), `busy-only must not contain "${word}"`);
  assert.ok(partner.items.every((i) => Object.keys(i).sort().join() === "all_day,end,kind,start"));
  assert.ok(!partner.items.some((i) => i.start === sgt("2026-12-08T19:00:00")), "a 'free' (transparent) event is not busy");
  assert.ok(partner.items.some((i) => i.all_day && i.start === "2026-12-12"));

  const status = (await op("lnk-dee@t", "status")).links[0];
  await op("lnk-dee@t", "update", { links: [{ link_id: status.link_id, share_mode: "details" }] });
  const details = (await op("lnk-eve@t", "events", WINDOW)).partner.items;
  assert.ok(details.some((i) => i.title === "Dinner with Jun" && i.location === "Orchard"));
  assert.ok(!JSON.stringify(details).includes("Dentist"), "a private (CLASS:PRIVATE) event stays busy-only");
  assert.ok(details.some((i) => i.kind === "busy" && i.start === sgt("2026-12-09T16:00:00")));
  const { preview } = await op("lnk-dee@t", "preview", WINDOW);
  assert.deepEqual(preview, { state: "sharing", items: details }, "preview matches the partner's view");

  await op("lnk-dee@t", "update", { links: [{ link_id: status.link_id, share_mode: "none" }] });
  assert.deepEqual((await op("lnk-eve@t", "events", WINDOW)).partner.items, [], "'sees nothing' applies at once");
  await op("lnk-dee@t", "update", { links: [{ link_id: status.link_id, share_mode: "busy" }] });
});

test("feeds are cached for 5 minutes and only while shown", async () => {
  const before = feeds.calls.length;
  await op("lnk-eve@t", "events", WINDOW);
  await op("lnk-dee@t", "events", WINDOW);
  assert.equal(feeds.calls.length, before, "served from the cache");
  const link = (await op("lnk-dee@t", "status")).links[0];
  await op("lnk-dee@t", "update", { links: [{ link_id: link.link_id, selected: false }] });
  const n = (await h.pool.query("select count(*)::int n from public.calendar_link_cache where link_id = $1", [link.link_id])).rows[0].n;
  assert.equal(n, 0, "a hidden link's cache is deleted");
  const { mine } = await op("lnk-dee@t", "events", WINDOW);
  assert.deepEqual(mine.items, [], "hidden from my schedule");
  assert.deepEqual((await op("lnk-eve@t", "events", WINDOW)).partner.items, [], "and from my partner's");
  await op("lnk-dee@t", "update", { links: [{ link_id: link.link_id, selected: true }] });
});

test("a link that stops working is flagged; nothing stale is shared", async () => {
  feeds.remove(HTTPS_LINK); // Public Calendar switched off on the iPhone
  await h.pool.query("delete from public.calendar_link_cache");
  const { mine, partner } = await op("lnk-dee@t", "events", { from: "2026-12-08", days: 3 });
  assert.deepEqual(mine.link_problems, ["Home"]);
  assert.equal((await op("lnk-dee@t", "status")).links[0].status, "broken");
  const eve = await op("lnk-eve@t", "events", WINDOW);
  assert.deepEqual([eve.partner.state, eve.partner.items], ["unavailable", []]);
  assert.equal(partner.state, "not_connected", "Eve has nothing connected");

  feeds.add(HTTPS_LINK, SAMPLE_FEED); // switched back on
  await op("lnk-dee@t", "events", { from: "2026-12-08", days: 3 });
  assert.equal((await op("lnk-dee@t", "status")).links[0].status, "active", "recovers by itself");
});

test("at most 5 links; removing the last one turns sharing off", async () => {
  for (let i = 1; i <= 4; i++) {
    const url = `https://p5-caldav.icloud.com/published/2/EXTRA${i}`;
    feeds.add(url, SAMPLE_FEED);
    await op("lnk-dee@t", "link_add", { url, name: `Extra ${i}` });
  }
  feeds.add("https://p5-caldav.icloud.com/published/2/EXTRA5", SAMPLE_FEED);
  await assert.rejects(op("lnk-dee@t", "link_add", { url: "https://p5-caldav.icloud.com/published/2/EXTRA5" }), /up to 5/);
  await assert.rejects(op("lnk-zed@t", "link_remove", { link_id: (await op("lnk-dee@t", "status")).links[0].link_id }).then(async () => {
    assert.equal((await op("lnk-dee@t", "status")).links.length, 5, "someone else's link can't be removed");
    throw new Error("ok");
  }), /ok/);

  for (const link of (await op("lnk-dee@t", "status")).links) await op("lnk-dee@t", "link_remove", { link_id: link.link_id });
  const status = await op("lnk-dee@t", "status");
  assert.deepEqual([status.links, status.share_with_partner], [[], false], "nothing left, so sharing resets to off");
  assert.equal((await op("lnk-eve@t", "events", WINDOW)).partner.state, "not_connected");
  const left = (await h.pool.query("select count(*)::int n from public.calendar_link_cache")).rows[0].n;
  assert.equal(left, 0, "caches removed with their links");
});

test("parser limits: a huge daily series stops at the window", () => {
  const feed = SAMPLE_FEED.replace("RRULE:FREQ=WEEKLY", "RRULE:FREQ=DAILY;INTERVAL=1");
  const window = { start: sgt("2026-12-07T00:00:00"), end: sgt("2026-12-14T00:00:00"), from: "2026-12-07", to: "2026-12-14" };
  const events = parseFeedEvents(ICAL, feed, window, { calendar_id: "x", name: "x" }, "Asia/Singapore");
  assert.equal(events.filter((e) => e.title === "Pilates").length, 7);
});
