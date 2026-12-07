// Phase 5: the real google-calendar handler + local test database + a mock
// Google (OAuth and Calendar API). Run after supabase/tests/run.sh.
import test from "node:test";
import assert from "node:assert/strict";
import { createCalendarHandler, SCOPES, zonedMidnight } from "../../supabase/functions/_shared/google-calendar.mjs";
import { createHarness } from "../telegram/harness.mjs";
import { createMockGoogle } from "./mock-google.mjs";

const h = createHarness();
const REDIRECT = "https://example.supabase.co/functions/v1/google-calendar/callback";
const APP = "https://jssoh26.github.io/baobao-universe/";
const google = createMockGoogle({ redirectUri: REDIRECT });
const KEY = Buffer.alloc(32, 7).toString("base64");
const NOW = Date.parse("2026-12-07T00:00:00Z"); // Mon 7 Dec, 08:00 in Singapore

const handler = createCalendarHandler({
  rpc: h.rpc,
  fetch: google.fetch,
  now: () => NOW,
  authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null),
  config: { clientId: google.clientId, clientSecret: google.clientSecret, redirectUri: REDIRECT, encryptionKey: KEY, appUrl: APP },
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

async function connect(email, googleEmail, options) {
  const { url } = await op(email, "connect_start");
  const callback = google.consent(url, googleEmail, options);
  const response = await handler(new Request(callback));
  return response.headers.get("location");
}

const sgt = (local) => new Date(`${local}+08:00`).toISOString();
const ev = (id, summary, start, end, extra = {}) => ({
  id, summary, start: { dateTime: sgt(start), timeZone: "Asia/Singapore" }, end: { dateTime: sgt(end), timeZone: "Asia/Singapore" }, ...extra,
});
const WINDOW = { from: "2026-12-07", days: 21 };

google.addAccount("alice@gmail.com", [
  {
    id: "alice@gmail.com", summary: "Alice", primary: true, timeZone: "Asia/Singapore", events: [
      { ...ev("standup", "Standup", "2026-12-07T09:30:00", "2026-12-07T10:00:00", {
        recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"], cancelledInstances: [1],
        description: "Daily notes doc", location: "Room 4", hangoutLink: "https://meet.google.com/abc-defg-hij",
        attendees: [{ email: "boss@corp.example", responseStatus: "accepted" }, { email: "alice@gmail.com", self: true, responseStatus: "accepted" }] }) },
      { id: "trip", summary: "Anniversary trip", start: { date: "2026-12-12" }, end: { date: "2026-12-14" }, location: "Bintan" },
      ev("therapy", "Therapy", "2026-12-08T18:00:00", "2026-12-08T19:00:00", { visibility: "private", location: "Clinic" }),
      ev("lunch", "Lunch with Mei", "2026-12-08T12:00:00", "2026-12-08T13:00:00", {
        location: "Tiong Bahru", description: "Bring the book", attendees: [{ email: "mei@friends.example", responseStatus: "accepted" }],
        hangoutLink: "https://meet.google.com/xyz", conferenceData: { entryPoints: [{ uri: "https://meet.google.com/xyz" }] } }),
      ev("gym", "Gym (free)", "2026-12-09T07:00:00", "2026-12-09T08:00:00", { transparency: "transparent" }),
      ev("declined", "Declined meeting", "2026-12-09T11:00:00", "2026-12-09T12:00:00", { attendees: [{ email: "alice@gmail.com", self: true, responseStatus: "declined" }] }),
      ev("late", "Late call", "2026-12-07T23:30:00", "2026-12-08T00:30:00"),
      ev("ov1", "Overlap A", "2026-12-10T14:00:00", "2026-12-10T15:00:00"),
      ev("ov2", "Overlap B", "2026-12-10T14:30:00", "2026-12-10T16:00:00"),
    ],
  },
  { id: "work@corp.example", summary: "Work", primary: false, timeZone: "America/New_York", events: [
    { id: "client", summary: "Client review", start: { dateTime: "2026-12-09T10:00:00-05:00", timeZone: "America/New_York" }, end: { dateTime: "2026-12-09T11:00:00-05:00", timeZone: "America/New_York" } },
  ] },
  { id: "secret@group.calendar.google.com", summary: "Surprise party plans", primary: false, timeZone: "Asia/Singapore", events: [
    ev("surprise", "Plan Bob's surprise", "2026-12-11T20:00:00", "2026-12-11T21:00:00"),
  ] },
]);
google.addAccount("bob@gmail.com", [{ id: "bob@gmail.com", summary: "Bob", primary: true, timeZone: "Asia/Singapore", events: [
  ev("bob1", "Football", "2026-12-08T19:00:00", "2026-12-08T21:00:00"),
] }]);
google.addAccount("carl@gmail.com", [{ id: "carl@gmail.com", summary: "Carl", primary: true, timeZone: "America/New_York", events: [
  { id: "carl1", summary: "Carl's dentist", start: { dateTime: "2026-12-08T09:00:00-05:00" }, end: { dateTime: "2026-12-08T10:00:00-05:00" } },
] }]);

const FORBIDDEN = ["Standup", "Lunch with Mei", "Therapy", "Tiong Bahru", "Room 4", "Bring the book", "Daily notes", "meet.google",
  "boss@corp", "mei@friends", "Client review", "Surprise", "Plan Bob", "Gym", "Bintan", "Anniversary", "hangout", "attendee", "description", "location", "title"];

test.after(() => h.end());

test("setup: two couples", async () => {
  await h.webRpc("cal-alice@t", "create_couple", { p_name: "Cal", p_timezone: "Asia/Singapore", p_display_name: "Alice" });
  const invite = (await h.asUser("cal-alice@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("cal-bob@t", "accept_couple_invite", { p_token: invite, p_display_name: "Bob" });
  await h.webRpc("cal-carl@t", "create_couple", { p_name: "Other", p_timezone: "America/New_York", p_display_name: "Carl" });
});

test("connect: minimum read-only scopes, PKCE, single-use state, tokens encrypted server-side", async () => {
  const { url } = await op("cal-alice@t", "connect_start");
  const p = new URL(url).searchParams;
  assert.equal(new URL(url).origin, "https://accounts.google.com");
  assert.deepEqual(p.get("scope").split(" ").sort(), [...SCOPES].sort());
  assert.ok(SCOPES.every((s) => s.endsWith(".readonly")), "read-only scopes only");
  assert.equal(p.get("access_type"), "offline");
  assert.equal(p.get("code_challenge_method"), "S256");

  const forged = await handler(new Request(`${REDIRECT}?code=x&state=not-a-real-state`));
  assert.match(forged.headers.get("location"), /calendar=error&reason=expired/);

  const callback = google.consent(url, "alice@gmail.com");
  const ok = await handler(new Request(callback));
  assert.equal(ok.headers.get("location"), `${APP}#calendar=connected`);
  const replay = await handler(new Request(callback));
  assert.match(replay.headers.get("location"), /reason=expired/, "the OAuth state is single-use");

  const row = (await h.pool.query("select * from public.google_connections where user_id = $1", [await h.user("cal-alice@t")])).rows[0];
  assert.match(row.access_token_enc, /^v1\./);
  assert.ok(!row.access_token_enc.includes("access-") && !row.refresh_token_enc.includes("refresh-"), "tokens are encrypted at rest");
  await assert.rejects(h.asUser("cal-alice@t", "select * from public.google_connections"), /permission denied/, "not even the owner can read token rows");
  await assert.rejects(h.asUser("cal-bob@t", "select * from public.google_event_cache"), /permission denied/);
  await assert.rejects(h.asUser("cal-bob@t", "select public.gcal_get($1)", [await h.user("cal-alice@t")]), /permission denied/);

  const status = await op("cal-alice@t", "status");
  assert.equal(JSON.stringify(status).includes("v1."), false, "the website never receives tokens");
  assert.equal(status.share_with_partner, false, "partner sharing starts off");
  assert.deepEqual(status.calendars.map((c) => [c.summary, c.selected, c.share_mode]),
    [["Alice", true, "busy"], ["Surprise party plans", false, "busy"], ["Work", false, "busy"]]);
});

test("a person who unticks a scope is not connected", async () => {
  const location = await connect("cal-carl@t", "carl@gmail.com", { dropScope: SCOPES[1] });
  assert.match(location, /reason=scopes/);
  assert.equal((await op("cal-carl@t", "status")).connected, false);
});

test("my schedule: recurring, all-day, time zones, declined and cancelled", async () => {
  const before = google.calls.length;
  const { mine, window, partner } = await op("cal-alice@t", "events", WINDOW);
  assert.equal(window.timezone, "Asia/Singapore");
  const request = google.calls.slice(before).find((c) => c.url.includes("/events?"));
  const params = new URL(request.url).searchParams;
  assert.equal(params.get("singleEvents"), "true", "recurring events are expanded by Google");
  assert.equal(params.get("timeMin"), "2026-12-06T16:00:00.000Z", "window starts at midnight Singapore time");
  assert.equal(params.get("timeMax"), "2026-12-27T16:00:00.000Z");

  const standups = mine.items.filter((e) => e.title === "Standup");
  assert.deepEqual(standups.map((e) => e.start), ["2026-12-07T01:30:00.000Z", "2026-12-21T01:30:00.000Z"], "weekly instances; the cancelled one is gone");
  assert.ok(standups.every((e) => e.recurring));
  const trip = mine.items.find((e) => e.title === "Anniversary trip");
  assert.deepEqual([trip.all_day, trip.start, trip.end], [true, "2026-12-12", "2026-12-14"], "all-day dates are kept as dates (end exclusive)");
  assert.equal(mine.items.find((e) => e.title === "Late call").start, "2026-12-07T15:30:00.000Z");
  assert.ok(!mine.items.some((e) => e.title === "Declined meeting"), "declined events are hidden");
  assert.ok(!mine.items.some((e) => e.title === "Client review"), "unselected calendars are not shown");
  assert.equal(partner.state, "not_connected", "Bob hasn't connected");
  assert.equal(partner.name, "Bob");
});

test("partner sharing: off by default, then busy-only blocks with no details", async () => {
  assert.equal((await op("cal-bob@t", "events", WINDOW)).partner.state, "not_sharing", "connected but not shared");

  await op("cal-alice@t", "update", { share_with_partner: true, calendars: [{ calendar_id: "work@corp.example", selected: true }] });
  const { partner } = await op("cal-bob@t", "events", WINDOW);
  assert.equal(partner.state, "sharing");
  const text = JSON.stringify(partner.items);
  for (const word of FORBIDDEN) assert.ok(!text.includes(word), `busy-only view must not contain "${word}"`);
  assert.ok(partner.items.every((i) => i.kind === "busy"));
  assert.ok(partner.items.every((i) => Object.keys(i).sort().join() === "all_day,end,kind,start"), "only time blocks");
  assert.ok(partner.items.some((i) => i.all_day && i.start === "2026-12-12"), "all-day busy block");
  assert.ok(partner.items.some((i) => i.start === sgt("2026-12-10T14:00:00") && i.end === sgt("2026-12-10T16:00:00")), "overlapping events merged into one block");
  assert.ok(!partner.items.some((i) => i.start === sgt("2026-12-09T07:00:00")), "a 'free' event is not busy");
  assert.ok(partner.items.some((i) => i.start === "2026-12-09T15:00:00.000Z"), "Work (New York) event is a busy block at the right instant");
  assert.ok(!partner.items.some((i) => i.start === sgt("2026-12-11T20:00:00")), "unselected calendar never shared");
});

test("details per calendar, private events stay busy, preview matches", async () => {
  await op("cal-alice@t", "update", { calendars: [{ calendar_id: "alice@gmail.com", share_mode: "details" }] });
  const { partner } = await op("cal-bob@t", "events", WINDOW);
  const lunch = partner.items.find((i) => i.title === "Lunch with Mei");
  assert.deepEqual(Object.keys(lunch).sort(), ["all_day", "description", "end", "kind", "location", "recurring", "start", "title"]);
  assert.equal(lunch.location, "Tiong Bahru");
  const text = JSON.stringify(partner.items);
  for (const word of ["Therapy", "Clinic", "meet.google", "mei@friends", "boss@corp", "hangout", "attendee", "Client review"]) {
    assert.ok(!text.includes(word), `details view must not contain "${word}"`);
  }
  assert.ok(partner.items.some((i) => i.kind === "busy" && i.start === sgt("2026-12-08T18:00:00")), "a private event is only a busy block");
  assert.ok(partner.items.some((i) => i.kind === "busy" && i.start === "2026-12-09T15:00:00.000Z"), "Work stays busy-only");

  const { preview } = await op("cal-alice@t", "preview", WINDOW);
  assert.deepEqual(preview, { state: partner.state, items: partner.items }, "the owner's preview is exactly what the partner receives");
});

test("cache never outlives sharing: off, per-calendar none, unselect", async () => {
  const calls = google.apiCalls();
  await op("cal-bob@t", "events", WINDOW);
  assert.equal(google.apiCalls(), calls, "served from the server-side cache");
  const cached = (await h.pool.query("select count(*)::int n from public.google_event_cache where user_id = $1", [await h.user("cal-alice@t")])).rows[0].n;
  assert.ok(cached > 0);

  await op("cal-alice@t", "update", { share_with_partner: false });
  const off = await op("cal-bob@t", "events", WINDOW);
  assert.deepEqual([off.partner.state, off.partner.items], ["not_sharing", []], "sharing off: nothing, immediately, despite cached events");
  assert.equal(google.apiCalls(), calls);

  await op("cal-alice@t", "update", { share_with_partner: true, calendars: [{ calendar_id: "work@corp.example", share_mode: "none" }] });
  const noneMode = await op("cal-bob@t", "events", WINDOW);
  assert.ok(!noneMode.partner.items.some((i) => i.start === "2026-12-09T15:00:00.000Z"), "a calendar set to 'nothing' disappears at once");

  await op("cal-alice@t", "update", { calendars: [{ calendar_id: "work@corp.example", selected: false }] });
  const workCache = (await h.pool.query("select count(*)::int n from public.google_event_cache where user_id = $1 and calendar_id = 'work@corp.example'", [await h.user("cal-alice@t")])).rows[0].n;
  assert.equal(workCache, 0, "cache of an unselected calendar is deleted");
});

test("expired access tokens are refreshed; revoked credentials are wiped and reconnectable", async () => {
  const fresh = { from: "2026-12-14", days: 7 }; // a window not in the cache yet
  google.expireAccessTokens(); // Google says 401; our stored expiry still looks valid
  const refreshed = await op("cal-alice@t", "events", fresh);
  assert.equal(refreshed.mine.state, "connected", "refreshed after a 401");
  await h.pool.query("update public.google_connections set access_token_expires_at = now() - interval '1 minute' where user_id = $1", [await h.user("cal-alice@t")]);
  assert.equal((await op("cal-alice@t", "events", { from: "2026-12-15", days: 3 })).mine.state, "connected", "refreshed before calling when expired");

  google.revokeAll("alice@gmail.com"); // e.g. removed in Google account settings
  const revoked = await op("cal-alice@t", "events", { from: "2026-12-16", days: 3 });
  assert.equal(revoked.mine.state, "needs_reconnect");
  const row = (await h.pool.query("select status, access_token_enc, refresh_token_enc from public.google_connections where user_id = $1", [await h.user("cal-alice@t")])).rows[0];
  assert.deepEqual(row, { status: "needs_reconnect", access_token_enc: null, refresh_token_enc: null }, "credentials wiped");
  const cache = (await h.pool.query("select count(*)::int n from public.google_event_cache where user_id = $1", [await h.user("cal-alice@t")])).rows[0].n;
  assert.equal(cache, 0, "cache wiped");
  const bob = await op("cal-bob@t", "events", WINDOW);
  assert.deepEqual([bob.partner.state, bob.partner.items], ["unavailable", []], "partner sees nothing while credentials are revoked");

  assert.match(await connect("cal-alice@t", "alice@gmail.com"), /calendar=connected/);
  const again = await op("cal-alice@t", "status");
  assert.equal(again.status, "active");
  assert.equal(again.share_with_partner, true, "settings kept across a reconnect");
  assert.equal(again.calendars.find((c) => c.is_primary).share_mode, "details");
});

test("disconnect removes tokens, cache and partner access at once, and revokes at Google", async () => {
  await connect("cal-bob@t", "bob@gmail.com");
  await op("cal-bob@t", "events", WINDOW); // warm the cache with Alice's events
  const revokes = google.calls.filter((c) => c.url.includes("/revoke")).length;
  await op("cal-alice@t", "disconnect");
  assert.equal(google.calls.filter((c) => c.url.includes("/revoke")).length, revokes + 1, "token revoked at Google");
  for (const table of ["google_connections", "google_calendars", "google_event_cache"]) {
    const n = (await h.pool.query(`select count(*)::int n from public.${table} where user_id = $1`, [await h.user("cal-alice@t")])).rows[0].n;
    assert.equal(n, 0, `${table} emptied`);
  }
  const bob = await op("cal-bob@t", "events", WINDOW);
  assert.deepEqual([bob.partner.state, bob.partner.items], ["not_connected", []]);
  assert.equal(bob.mine.items[0].title, "Football", "Bob's own schedule is unaffected");
  assert.equal((await op("cal-alice@t", "status")).connected, false);
});

test("two couples are isolated; the API takes no user ids", async () => {
  await connect("cal-alice@t", "alice@gmail.com");
  await op("cal-alice@t", "update", { share_with_partner: true });
  assert.match(await connect("cal-carl@t", "carl@gmail.com"), /calendar=connected/);
  const carl = await op("cal-carl@t", "events", { ...WINDOW, user_id: await h.user("cal-alice@t"), partner_id: await h.user("cal-alice@t") });
  assert.equal(carl.window.timezone, "America/New_York");
  assert.equal(carl.partner.state, "no_partner");
  assert.ok(!JSON.stringify(carl).includes("Alice") && !JSON.stringify(carl).includes("alice@"), "nothing from the other couple");
  assert.equal(carl.mine.items[0].title, "Carl's dentist");
  const carlPreview = await op("cal-carl@t", "preview", { user_id: await h.user("cal-alice@t") });
  assert.equal(carlPreview.preview.state, "not_sharing", "preview is always your own");
  assert.equal(zonedMidnight("2026-12-07", "America/New_York").toISOString(), "2026-12-07T05:00:00.000Z");
  assert.equal(zonedMidnight("2026-03-08", "America/New_York").toISOString(), "2026-03-08T05:00:00.000Z", "DST day starts at the right instant");
  const unauth = await handler(new Request("https://x/google-calendar", { method: "POST", body: JSON.stringify({ op: "events" }) }));
  assert.equal(unauth.status, 401);
});

test("Calendar API off at Google: back to the app with a clear reason, nothing stored, grant revoked", async () => {
  const errors = [];
  const apiOff = createCalendarHandler({
    rpc: h.rpc, now: () => NOW,
    fetch: async (input, init) => (String(input).includes("/users/me/calendarList")
      ? new Response(JSON.stringify({ error: { code: 403, message: "Google Calendar API has not been used in project 1 before or it is disabled.",
        errors: [{ reason: "accessNotConfigured" }], status: "PERMISSION_DENIED" } }), { status: 403, headers: { "content-type": "application/json" } })
      : google.fetch(input, init)),
    authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null),
    config: { clientId: google.clientId, clientSecret: google.clientSecret, redirectUri: REDIRECT, encryptionKey: KEY, appUrl: APP },
    log: { error: (...a) => errors.push(a.join(" ")) },
  });
  await h.webRpc("cal-dan@t", "create_couple", { p_name: "Off", p_timezone: "Asia/Singapore", p_display_name: "Dan" });
  google.addAccount("dan@gmail.com", [{ id: "dan@gmail.com", summary: "Dan", primary: true, timeZone: "Asia/Singapore", events: [] }]);
  const start = await apiOff(new Request("https://x/google-calendar", {
    method: "POST", headers: { authorization: "Bearer jwt:cal-dan@t", "content-type": "application/json" }, body: JSON.stringify({ op: "connect_start" }),
  }));
  const revokes = google.calls.filter((c) => c.url.includes("/revoke")).length;
  const back = await apiOff(new Request(google.consent((await start.json()).url, "dan@gmail.com")));
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), `${APP}#calendar=error&reason=api_disabled`);
  assert.equal(google.calls.filter((c) => c.url.includes("/revoke")).length, revokes + 1, "the grant is handed back");
  assert.equal((await op("cal-dan@t", "status")).connected, false, "nothing stored");
  assert.ok(errors.some((e) => e.includes("403") && e.includes("accessNotConfigured")), "Google's reason is in the function log");
});
