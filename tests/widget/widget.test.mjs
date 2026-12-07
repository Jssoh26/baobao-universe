// Home-screen widget feed: the real widget + google-calendar handlers, the
// local test database and a mock Google. Run after supabase/tests/run.sh.
import test from "node:test";
import assert from "node:assert/strict";
import { createCalendarHandler } from "../../supabase/functions/_shared/google-calendar.mjs";
import { createInProcessCalendar } from "../../supabase/functions/_shared/widget-calendar.mjs";
import { createWidgetHandler, freeTogetherToday } from "../../supabase/functions/_shared/widget.mjs";
import { newPetState } from "../../supabase/functions/_shared/pet-rules.mjs";
import { createHarness } from "../telegram/harness.mjs";
import { createMockGoogle } from "../calendar/mock-google.mjs";

const h = createHarness();
const REDIRECT = "https://example.supabase.co/functions/v1/google-calendar/callback";
const APP = "https://example.github.io/baobao-universe/";
const KEY = Buffer.alloc(32, 9).toString("base64");
const google = createMockGoogle({ redirectUri: REDIRECT });

// "Now" is 10:00 today in Singapore (the couple's day, as the database sees it).
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore" }).format(new Date());
const sgt = (time) => new Date(`${TODAY}T${time}+08:00`).toISOString();
const NOW = Date.parse(sgt("10:00:00"));
const minusDays = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

const config = { clientId: google.clientId, clientSecret: google.clientSecret, redirectUri: REDIRECT, encryptionKey: KEY, appUrl: APP };
const quiet = { error: (...a) => process.env.DEBUG && console.error(...a) };
// The website's calendar handler (signed-in users), used to connect and share.
const site = createCalendarHandler({ rpc: h.rpc, fetch: google.fetch, now: () => NOW, config, log: quiet,
  authenticateUser: async (jwt) => (jwt.startsWith("jwt:") ? h.user(jwt.slice(4)) : null) });
const widget = createWidgetHandler({
  rpc: h.rpc, now: () => NOW, appUrl: APP, log: quiet,
  calendarEvents: createInProcessCalendar((authenticateUser) =>
    createCalendarHandler({ rpc: h.rpc, fetch: google.fetch, now: () => NOW, config, log: quiet, authenticateUser })),
});

async function calendarOp(email, op, body = {}) {
  const response = await site(new Request("https://example.supabase.co/functions/v1/google-calendar", {
    method: "POST", headers: { authorization: `Bearer jwt:${email}`, "content-type": "application/json" },
    body: JSON.stringify({ op, ...body }),
  }));
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function connect(email, googleEmail) {
  const { url } = await calendarOp(email, "connect_start");
  await site(new Request(google.consent(url, googleEmail)));
}

const call = (query, headers = {}) => widget(new Request(`https://example.supabase.co/functions/v1/widget${query}`, { headers }));
async function feed(token) {
  const response = await call("", { "x-widget-token": token });
  return { status: response.status, body: await response.json() };
}

const ev = (id, summary, start, end, extra = {}) => ({ id, summary, start: { dateTime: sgt(start) }, end: { dateTime: sgt(end) }, ...extra });
google.addAccount("wz-wen@gmail.com", [{ id: "wz-wen@gmail.com", summary: "Wen", primary: true, timeZone: "Asia/Singapore", events: [
  ev("standup", "Standup", "09:00:00", "09:30:00"),
  ev("lunch", "Lunch", "12:30:00", "13:30:00"),
  ev("dinner", "Dinner date", "19:00:00", "21:00:00"),
] }]);
google.addAccount("wz-wu@gmail.com", [{ id: "wz-wu@gmail.com", summary: "Wu", primary: true, timeZone: "Asia/Singapore", events: [
  ev("work", "Secret project", "10:00:00", "12:00:00"),
] }]);

let wenToken;

test.before(async () => {
  await h.webRpc("wz-wen@t", "create_couple", { p_name: "Bears", p_timezone: "Asia/Singapore", p_display_name: "Wen", p_together_since: minusDays(100) });
  const invite = (await h.asUser("wz-wen@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("wz-wu@t", "accept_couple_invite", { p_token: invite, p_display_name: "Wu" });
  await h.webRpc("wz-zoe@t", "create_couple", { p_name: "Elsewhere", p_timezone: "UTC", p_display_name: "Zoe" });

  const situps = await h.webRpc("wz-wen@t", "add_my_exercise", { p_name: "Sit-ups", p_daily_target: 20 });
  await h.webRpc("wz-wu@t", "add_my_exercise", { p_name: "Push-ups", p_daily_target: 10 });
  await h.webRpc("wz-wen@t", "log_my_exercise", { p_exercise_id: situps.id ?? situps.exercise_id, p_reps: 15, p_client_key: "widget-test-0001" });
  await h.rpc("pet_create", { p_user_id: await h.user("wz-wen@t"), p_state: newPetState(NOW), p_source: "web" });
});

test.after(() => h.end());

test("no link, a malformed link or a made-up link gets nothing", async () => {
  assert.equal((await call("")).status, 401);
  assert.equal((await call("?t=hello")).status, 401);
  const madeUp = await feed("a".repeat(48));
  assert.equal(madeUp.status, 401);
  assert.match(madeUp.body.error, /turned off or replaced/);
  assert.equal((await widget(new Request("https://x/functions/v1/widget", { method: "POST" }))).status, 405);
});

test("a widget link is made on the website and stored only as a hash", async () => {
  assert.deepEqual(await h.webRpc("wz-wen@t", "my_widget_token_status"), { active: false });
  const made = await h.webRpc("wz-wen@t", "create_my_widget_token");
  wenToken = made.token;
  assert.match(wenToken, /^[0-9a-f]{48}$/);
  const row = (await h.pool.query("select encode(token_hash, 'hex') as hash from public.widget_tokens where user_id = $1", [await h.user("wz-wen@t")])).rows[0];
  assert.notEqual(row.hash, wenToken, "the token itself is never stored");
  await assert.rejects(h.asUser("wz-wen@t", "select * from public.widget_tokens"), /permission denied/, "not readable, even by the owner");
  await assert.rejects(h.asUser("wz-wen@t", "select public.widget_resolve($1)", [wenToken]), /permission denied/, "only the widget function resolves links");
  await assert.rejects(h.asUser("wz-wen@t", "select public.widget_summary($1)", [await h.user("wz-wu@t")]), /permission denied/);
  await assert.rejects(h.webRpc("wz-loner@t", "create_my_widget_token"), /Join a couple space/);
});

test("the feed shows days together, exercise, Xiaobaobao and today's plans", async () => {
  await connect("wz-wen@t", "wz-wen@gmail.com");
  const before = await feed(wenToken);
  assert.equal(before.status, 200);
  const w = before.body;
  assert.equal(w.days_together, 100);
  assert.equal(w.lines.days, "💞 100 days together");
  assert.equal(w.today, TODAY);
  assert.deepEqual([w.me.name, w.partner.name], ["Wen", "Wu"]);

  assert.deepEqual([w.exercise.me.percent, w.exercise.me.done, w.exercise.me.due], [75, 15, 20]);
  assert.deepEqual(w.exercise.me.left, [{ name: "Sit-ups", left: 5 }]);
  assert.equal(w.exercise.partner.percent, 0);
  assert.equal(w.lines.exercise, "💪 Wen 75% · Wu 0%");

  assert.equal(w.pet.name, "Xiaobaobao");
  assert.match(w.pet.mood_label, /Content|Curious|Delighted|sleepy|Resting/);
  assert.ok(w.pet.happiness >= 0 && w.pet.energy >= 0);
  assert.match(w.lines.pet, /^🐻 .+ · 😊\d+ ⚡\d+ 💞\d+$/);

  // Standup (9:00) is over at 10:00; lunch and dinner are still to come.
  assert.equal(w.plans.state, "connected");
  assert.deepEqual(w.plans.next.map((n) => [n.time, n.title]), [["12:30 pm", "Lunch"], ["7:00 pm", "Dinner date"]]);
  assert.equal(w.lines.plans, "📅 12:30 pm Lunch (+1)");
  assert.equal(w.plans.partner_sharing, false);
  assert.equal(w.lines.together, "", "no free-together line until Wu shares");
  assert.equal(w.open_url, APP);
  assert.equal(JSON.stringify(w).includes(wenToken), false, "the token is never echoed back");

  // The link also works as ?t= (for widget apps that can't send headers).
  assert.equal((await call(`?t=${wenToken}`)).status, 200);
  const status = await h.webRpc("wz-wen@t", "my_widget_token_status");
  assert.equal(status.active, true);
  assert.ok(status.last_used_at, "last use is shown on the website");
});

test("free together respects the partner's sharing and never shows their event titles in busy mode", async () => {
  await connect("wz-wu@t", "wz-wu@gmail.com");
  await calendarOp("wz-wu@t", "update", { share_with_partner: true });
  const { body: w } = await feed(wenToken);
  assert.equal(w.plans.partner_sharing, true);
  // 10:00 now · Wu busy 10–12 · Wen lunch 12:30–13:30 (gap too short) · dinner 19:00.
  assert.equal(w.plans.free_together, "1:30 pm–7:00 pm");
  assert.equal(w.lines.together, "💞 Free together 1:30 pm–7:00 pm");
  assert.equal(JSON.stringify(w).includes("Secret project"), false, "Wu's busy-only event title never appears");
});

test("free together: all-day busy days, nothing left today, and short gaps", () => {
  const at = (t) => sgt(t);
  const now = Date.parse(at("10:00:00"));
  assert.equal(freeTogetherToday([{ all_day: true, start: TODAY, end: "9999-12-31" }], [], TODAY, "Asia/Singapore", now), null);
  assert.equal(freeTogetherToday([], [], TODAY, "Asia/Singapore", Date.parse(at("22:30:00"))), null, "under an hour before 11 pm");
  const slot = freeTogetherToday([{ start: at("10:00:00"), end: at("22:30:00") }], [], TODAY, "Asia/Singapore", now);
  assert.equal(slot, null);
  const free = freeTogetherToday([{ start: at("11:00:00"), end: at("12:00:00"), busy: false }], [], TODAY, "Asia/Singapore", now);
  assert.equal(new Date(free.start).toISOString(), at("10:00:00"), "events marked free don't block");
});

test("each person's link shows their own view; another couple's link shows theirs", async () => {
  const wuToken = (await h.webRpc("wz-wu@t", "create_my_widget_token")).token;
  const { body: wu } = await feed(wuToken);
  assert.equal(wu.me.name, "Wu");
  assert.equal(wu.lines.exercise, "💪 Wu 0% · Wen 75%");
  assert.equal(wu.pet, null, "Wu hasn't adopted yet");
  assert.equal(wu.lines.pet, "🐻 Adopt Xiaobaobao in the app");

  const zoeToken = (await h.webRpc("wz-zoe@t", "create_my_widget_token")).token;
  const { body: zoe } = await feed(zoeToken);
  assert.equal(zoe.me.name, "Zoe");
  assert.equal(zoe.partner, null);
  assert.equal(zoe.days_together, null);
  assert.equal(zoe.lines.days, "💞 Set your anniversary in the app");
  assert.equal(zoe.plans.state, "not_connected");
  assert.equal(zoe.lines.plans, "📅 Connect a calendar in the app");
  assert.doesNotMatch(JSON.stringify(zoe), /Wen|Wu|Sit-ups|Lunch/);
});

test("replacing a link stops the old one; turning it off stops it", async () => {
  const old = wenToken;
  wenToken = (await h.webRpc("wz-wen@t", "create_my_widget_token")).token;
  assert.equal((await feed(old)).status, 401, "the replaced link stops working");
  assert.equal((await feed(wenToken)).status, 200);
  await h.webRpc("wz-wen@t", "revoke_my_widget_token");
  assert.equal((await feed(wenToken)).status, 401);
  assert.deepEqual(await h.webRpc("wz-wen@t", "my_widget_token_status"), { active: false });
});
