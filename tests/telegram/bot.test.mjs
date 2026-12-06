// End-to-end tests of the Telegram exercise flow: the real bot handler and
// reminder runner against the local test database, with a mock Telegram API.
// Run after supabase/tests/run.sh has created the database:
//   PGHOST=... PGPORT=... npm run test:telegram
import test from "node:test";
import assert from "node:assert/strict";
import { createBot, createWebhookHandler, parseCommand, parseLogArgs } from "../../supabase/functions/_shared/telegram-bot.mjs";
import { runReminders, createReminderHandler } from "../../supabase/functions/_shared/reminders.mjs";
import { createHarness, createMockTelegram, tgUser, dm, group, message, update, callback } from "./harness.mjs";

const h = createHarness();
const telegram = createMockTelegram();
const bot = createBot({ rpc: h.rpc, telegram, botUsername: "BaobaoBot" });

const carol = tgUser(3001, "Carol", "carol");
const dave = tgUser(3002, "Dave", "dave");
const erin = tgUser(4001, "Erin", "erin");
const stranger = tgUser(5001, "Sam", "sam");
const groupC = group(-3000);
const groupE = group(-4000);
const ids = {};

async function send(body, id) {
  telegram.clear();
  return bot.handleUpdate(update(body, id));
}

async function logsFor(email) {
  const { rows } = await h.pool.query(
    `select l.*, e.name from public.exercise_logs l join public.exercises e on e.id = l.exercise_id
      where l.user_id = $1 order by l.recorded_at`, [await h.user(email)]);
  return rows;
}

async function balance(email, name) {
  const rows = await h.asUser(email, "select * from public.exercise_balances(auth.uid(), public.couple_today(public.current_couple_id())) where name = $1", [name]);
  return rows[0];
}

test.after(() => h.end());

test("parsing", () => {
  assert.deepEqual(parseCommand("/log@BaobaoBot situps 15", "BaobaoBot"), { name: "log", args: "situps 15" });
  assert.equal(parseCommand("/log@OtherBot situps 15", "BaobaoBot"), null);
  assert.deepEqual(parseLogArgs("situps 15"), { exercise: "situps", reps: 15 });
  assert.deepEqual(parseLogArgs("15 jumping jacks"), { exercise: "jumping jacks", reps: 15 });
  assert.equal(parseLogArgs("situps"), null);
});

test("setup: two couples sign up on the website", async () => {
  // Couple C (Singapore) and couple E (London)
  ids.coupleC = await h.webRpc("carol@t", "create_couple", { p_name: "C", p_timezone: "Asia/Singapore", p_display_name: "Carol" });
  const invite = (await h.asUser("carol@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("dave@t", "accept_couple_invite", { p_token: invite, p_display_name: "Dave" });
  ids.coupleE = await h.webRpc("erin@t", "create_couple", { p_name: "E", p_timezone: "Europe/London", p_display_name: "Erin" });

  ids.carolSit = (await h.webRpc("carol@t", "add_my_exercise", { p_name: "Sit-ups", p_daily_target: 20 })).id;
  ids.carolPush = (await h.webRpc("carol@t", "add_my_exercise", { p_name: "Push-ups", p_daily_target: 10 })).id;
  ids.davePush = (await h.webRpc("dave@t", "add_my_exercise", { p_name: "Push-ups", p_daily_target: 10 })).id;
  ids.erinSquat = (await h.webRpc("erin@t", "add_my_exercise", { p_name: "Squats", p_daily_target: 30 })).id;
});

test("linking: personal codes in DM, group code in the group", async () => {
  const carolCode = (await h.webRpc("carol@t", "create_telegram_link_code", { p_purpose: "account" })).code;
  await send({ message: message({ from: carol, chat: dm(carol), text: `/start ${carolCode}` }) });
  assert.match(telegram.lastText(), /Linked! Hi Carol/);

  await send({ message: message({ from: stranger, chat: dm(stranger), text: `/link ${carolCode}` }) });
  assert.match(telegram.lastText(), /invalid, used or expired/, "a link code is single-use");

  const daveCode = (await h.webRpc("dave@t", "create_telegram_link_code", { p_purpose: "account" })).code;
  await send({ message: message({ from: dave, chat: group(-1), text: `/link ${daveCode}` }) });
  assert.match(telegram.lastText(), /private chat/, "personal codes are refused in groups");
  await send({ message: message({ from: dave, chat: dm(dave), text: `/link ${daveCode}` }) });
  assert.match(telegram.lastText(), /Linked! Hi Dave/);

  const erinCode = (await h.webRpc("erin@t", "create_telegram_link_code", { p_purpose: "account" })).code;
  await send({ message: message({ from: erin, chat: dm(erin), text: `/start ${erinCode}` }) });

  const groupCode = (await h.webRpc("dave@t", "create_telegram_link_code", { p_purpose: "group" })).code;
  await send({ message: message({ from: carol, chat: groupC, text: `/linkgroup ${groupCode}` }) });
  assert.match(telegram.lastText(), /post your group code here yourself/, "only the code's creator can use it");
  await send({ message: message({ from: dave, chat: groupC, text: `/linkgroup@BaobaoBot ${groupCode}` }) });
  assert.match(telegram.lastText(), /now linked to <b>C<\/b>/);

  const erinGroup = (await h.webRpc("erin@t", "create_telegram_link_code", { p_purpose: "group" })).code;
  await send({ message: message({ from: erin, chat: groupC, text: `/linkgroup ${erinGroup}` }) });
  assert.match(telegram.lastText(), /already linked to another couple/);
  await send({ message: message({ from: erin, chat: groupE, text: `/linkgroup ${erinGroup}` }) });
  assert.match(telegram.lastText(), /now linked to <b>E<\/b>/);

  const overview = await h.webRpc("carol@t", "get_exercise_overview");
  assert.equal(overview.group.title, "Baobao group");
  assert.deepEqual(overview.members.map((m) => m.telegram_linked), [true, true]);
});

test("group: post a video, reply /log situps 15, get the updated balance", async () => {
  const video = message({ from: carol, chat: groupC, video: true });
  await send({ message: video });
  assert.equal(telegram.sent().length, 0, "the bot stays quiet for ordinary posts");

  const command = message({ from: carol, chat: groupC, text: "/log situps 15", reply_to_message: video });
  const result = await send({ message: command }, 810001);
  assert.equal(result.status, "ok");
  assert.match(telegram.lastText(), /Logged <b>15 Sit-ups<\/b> for Carol \(self-reported, 🎥 video saved\)/);
  assert.match(telegram.lastText(), /<b>Sit-ups<\/b>: <b>5<\/b> to go · 20 due \(20 today\) · 15 done/);
  assert.equal(telegram.sent()[0].payload.reply_parameters.message_id, command.message_id);

  const [log] = await logsFor("carol@t");
  assert.equal(log.reps, 15);
  assert.equal(log.source, "telegram_group");
  assert.equal(Number(log.evidence_message_id), video.message_id, "evidence points at the video message");
  assert.equal(log.evidence.kind, "video");
  assert.equal(log.self_reported, true);

  // Telegram retries the same update (e.g. our 200 was lost)
  assert.equal((await send({ message: command }, 810001)).status, "duplicate");
  assert.equal(telegram.sent().length, 0);
  // Same message delivered under another update id: still one log
  await send({ message: command });
  assert.match(telegram.lastText(), /Already counted: 15 Sit-ups/);
  assert.equal((await logsFor("carol@t")).length, 1);

  // The same video cannot count twice for the same exercise
  await send({ message: message({ from: carol, chat: groupC, text: "/log situps 5", reply_to_message: video }) });
  assert.match(telegram.lastText(), /already counted for Sit-ups/);
  // …but it can cover another exercise
  await send({ message: message({ from: carol, chat: groupC, text: "/log 10 push ups", reply_to_message: video }) });
  assert.match(telegram.lastText(), /<b>Push-ups<\/b>: done \(10\/10\)/);
});

test("group: caption command, partner's video, other couples and strangers", async () => {
  await send({ message: message({ from: dave, chat: groupC, video: true, caption: "/log pushups 7" }) });
  assert.match(telegram.lastText(), /Logged <b>7 Push-ups<\/b> for Dave \(self-reported, 🎥 video saved\)/);
  assert.match(telegram.lastText(), /<b>3<\/b> to go/);

  const daveVideo = message({ from: dave, chat: groupC, video: true });
  await send({ message: daveVideo });
  await send({ message: message({ from: carol, chat: groupC, text: "/log situps 5", reply_to_message: daveVideo }) });
  assert.match(telegram.lastText(), /reply to <b>your own<\/b> video/);

  await send({ message: message({ from: carol, chat: groupC, text: "/log pushups 99", reply_to_message: daveVideo }) });
  assert.equal((await logsFor("dave@t")).length, 1, "nobody can log against their partner's record");

  await send({ message: message({ from: erin, chat: groupC, text: "/log squats 30" }) });
  assert.match(telegram.lastText(), /not linked to your couple space/, "a member of another couple is rejected");
  await send({ message: message({ from: stranger, chat: groupC, text: "/log situps 30" }) });
  assert.match(telegram.lastText(), /not linked yet/, "unlinked senders are rejected");
  await send({ message: message({ from: carol, chat: groupE, text: "/log situps 30" }) });
  assert.match(telegram.lastText(), /not linked to your couple space/, "you cannot log in another couple's group");
  await send({ message: message({ from: carol, chat: groupC, text: "/log burpees 30" }) });
  assert.match(telegram.lastText(), /Your exercises: Sit-ups, Push-ups/);
  assert.equal((await logsFor("erin@t")).length, 0);
});

test("concurrency: simultaneous check-ins all count; simultaneous retries count once", async () => {
  const before = (await balance("carol@t", "Sit-ups")).logged;
  await Promise.all([
    send({ message: message({ from: carol, chat: groupC, text: "/log situps 3" }) }),
    send({ message: message({ from: carol, chat: groupC, text: "/log situps 2" }) }),
  ]);
  assert.equal((await balance("carol@t", "Sit-ups")).logged, before + 5);

  const same = message({ from: carol, chat: groupC, text: "/log situps 1" });
  const results = await Promise.all([1, 2, 3].map(() => bot.handleUpdate(update({ message: same }, 820001))));
  assert.equal(results.filter((r) => r.status === "ok").length, 1, "the update is processed once");
  const racing = await Promise.all([
    bot.handleUpdate(update({ message: same })),
    bot.handleUpdate(update({ message: same })),
  ]);
  assert.ok(racing.every((r) => r.status === "ok"));
  assert.equal((await balance("carol@t", "Sit-ups")).logged, before + 6, "the same message never counts twice");
});

test("/undo and /today", async () => {
  const before = (await balance("carol@t", "Sit-ups")).logged;
  const undo = message({ from: carol, chat: groupC, text: "/undo" });
  await send({ message: undo });
  assert.match(telegram.lastText(), /Removed 1 Sit-ups/);
  await send({ message: undo });
  assert.match(telegram.lastText(), /Already undone/, "a repeated /undo does not remove a second check-in");
  assert.equal((await balance("carol@t", "Sit-ups")).logged, before - 1);

  await send({ message: message({ from: dave, chat: groupC, text: "/today" }) });
  assert.match(telegram.lastText(), /<b>Carol<\/b>/);
  assert.match(telegram.lastText(), /<b>Dave<\/b>/, "the group sees both partners");
  await send({ message: message({ from: dave, chat: dm(dave), text: "/today" }) });
  assert.doesNotMatch(telegram.lastText(), /Carol/, "a DM shows only the sender");
});

test("guided DM check-in with video, buttons and double taps", async () => {
  const before = (await balance("carol@t", "Push-ups")).logged;
  await send({ message: message({ from: carol, chat: dm(carol), text: "/checkin" }) });
  assert.match(telegram.lastText(), /Send your time-lapse video/);

  await send({ message: message({ from: carol, chat: dm(carol), text: "hello" }) });
  assert.match(telegram.lastText(), /Send a video/);

  const video = message({ from: carol, chat: dm(carol), video: true });
  await send({ message: video });
  assert.match(telegram.lastText(), /Got your video 🎥 Which exercise\?/);
  const buttons = telegram.sent().at(-1).payload.reply_markup.inline_keyboard.flat();
  const pushButton = buttons.find((b) => b.text.startsWith("Push-ups"));
  assert.ok(pushButton);

  // A button forged for the partner's exercise is refused by the database.
  await send({ callback_query: { id: "forge", from: carol, message: { message_id: 1, chat: dm(carol) }, data: `ci:ex:${ids.davePush}` } });
  assert.match(telegram.lastText(), /not on your list/);

  const prompt = { message_id: 2, chat: dm(carol) };
  await bot.handleUpdate(callback(carol, prompt, pushButton.callback_data));
  assert.match(telegram.lastText(), /How many <b>Push-ups<\/b>/);

  // Double tap on "5", processed concurrently, then a late third tap
  await Promise.all([
    bot.handleUpdate(callback(carol, prompt, "ci:reps:5")),
    bot.handleUpdate(callback(carol, prompt, "ci:reps:5")),
  ]);
  await bot.handleUpdate(callback(carol, prompt, "ci:reps:5"));
  assert.equal((await balance("carol@t", "Push-ups")).logged, before + 5, "one check-in counts once");
  const dmLog = (await logsFor("carol@t")).find((l) => l.source === "telegram_dm");
  assert.equal(Number(dmLog.evidence_message_id), video.message_id);

  // Typed reps, no video
  await send({ message: message({ from: dave, chat: dm(dave), text: "/checkin" }) });
  await bot.handleUpdate(callback(dave, { message_id: 3, chat: dm(dave) }, "ci:skip"));
  await bot.handleUpdate(callback(dave, { message_id: 3, chat: dm(dave) }, `ci:ex:${ids.davePush}`));
  await send({ message: message({ from: dave, chat: dm(dave), text: "3" }) });
  assert.match(telegram.lastText(), /Logged <b>3 Push-ups<\/b> for Dave \(self-reported\)/);
  assert.match(telegram.lastText(), /Push-ups<\/b>: done \(10\/10\)/);

  // A video sent in DM without /checkin starts a check-in too
  await send({ message: message({ from: dave, chat: dm(dave), video: true }) });
  assert.match(telegram.lastText(), /Which exercise\?/);
  await send({ message: message({ from: dave, chat: dm(dave), text: "/cancel" }) });
});

test("midnight boundary uses the couple's timezone and the message time", async () => {
  const at = (iso) => Math.floor(new Date(iso).getTime() / 1000);
  await send({ message: message({ from: carol, chat: groupC, text: "/log situps 1", date: at("2026-11-20T15:59:59Z") }) });
  await send({ message: message({ from: carol, chat: groupC, text: "/log situps 1", date: at("2026-11-20T16:00:00Z") }) });
  const days = (await logsFor("carol@t")).filter((l) => l.occurred_at < new Date("2026-11-21")).map((l) => l.workout_date.toISOString().slice(0, 10));
  // pg returns dates at local midnight of the test machine; compare via SQL instead
  const { rows } = await h.pool.query(
    "select workout_date::text d from public.exercise_logs where user_id = $1 and occurred_at between '2026-11-20' and '2026-11-21' order by occurred_at",
    [await h.user("carol@t")]);
  assert.deepEqual(rows.map((r) => r.d), ["2026-11-20", "2026-11-21"], "23:59:59 and 00:00:00 Singapore land on different days");
  assert.equal(days.length, 2);
  await h.pool.query("delete from public.exercise_logs where occurred_at < '2026-11-25' and user_id = $1", [await h.user("carol@t")]);
});

test("website and bot share records; corrections recalculate", async () => {
  const overview = await h.webRpc("dave@t", "get_exercise_overview");
  const carolView = overview.members.find((m) => m.display_name === "Carol");
  assert.ok(carolView.recent_logs.some((l) => l.has_video && l.exercise_name === "Sit-ups"), "partner sees Carol's Telegram check-ins");
  assert.equal(carolView.reminder, null, "partner cannot see Carol's reminder settings");

  const before = await balance("carol@t", "Sit-ups");
  const groupLog = (await logsFor("carol@t")).find((l) => l.reps === 15);
  await h.webRpc("carol@t", "correct_my_exercise_log", { p_log_id: groupLog.id, p_new_reps: 12 });
  const after = await balance("carol@t", "Sit-ups");
  assert.equal(after.logged, before.logged - 3);
  assert.equal(after.remaining, before.remaining + 3);

  await assert.rejects(h.webRpc("dave@t", "correct_my_exercise_log", { p_log_id: groupLog.id, p_new_reps: 1 }), /own check-ins/);
  await assert.rejects(h.webRpc("erin@t", "get_exercise_overview").then((o) => {
    if (JSON.stringify(o).includes("Carol")) throw new Error("leak");
    throw new Error("isolated");
  }), /isolated/, "the other couple's overview never includes couple C");
  const erinReads = await h.asUser("erin@t", "select count(*)::int n from public.exercise_logs where couple_id = $1", [ids.coupleC]);
  assert.equal(erinReads[0].n, 0, "the other couple cannot read couple C logs");
  await assert.rejects(h.asUser("erin@t", "update public.exercise_logs set reps = 1"), /permission denied/);

  const webLog = await h.webRpc("dave@t", "log_my_exercise", { p_exercise_id: ids.davePush, p_reps: 2, p_client_key: "web-click-0001" });
  const again = await h.webRpc("dave@t", "log_my_exercise", { p_exercise_id: ids.davePush, p_reps: 2, p_client_key: "web-click-0001" });
  assert.equal(again.duplicate, true);
  assert.equal(again.log_id, webLog.log_id, "website retries are idempotent too");
});

test("reminders: DM or group at each person's local time, once per day, retried on failure", async () => {
  await h.webRpc("carol@t", "set_my_reminder", { p_enabled: true, p_remind_at: "07:00", p_destination: "dm" });
  await h.webRpc("dave@t", "set_my_reminder", { p_enabled: true, p_remind_at: "07:00", p_destination: "group" });
  await h.webRpc("erin@t", "set_my_reminder", { p_enabled: true, p_remind_at: "07:00", p_destination: "dm" });

  // 07:05 in Singapore on 2026-12-10 = 23:05 UTC on the 9th; London is still 23:05 on the 9th.
  telegram.clear();
  telegram.failNext("sendMessage");
  let result = await runReminders({ rpc: h.rpc, telegram, now: new Date("2026-12-09T23:05:00Z"), log: { error() {} } });
  assert.deepEqual([result.due, result.sent, result.failed], [2, 1, 1]);

  telegram.clear();
  result = await runReminders({ rpc: h.rpc, telegram, now: new Date("2026-12-09T23:10:00Z") });
  assert.deepEqual([result.due, result.sent], [1, 1], "the failed reminder is retried, the sent one is not repeated");

  telegram.clear();
  result = await runReminders({ rpc: h.rpc, telegram, now: new Date("2026-12-09T23:15:00Z") });
  assert.equal(result.due, 0);

  const { rows } = await h.pool.query(
    "select status, attempts from public.reminder_deliveries where user_id in ($1, $2) and workout_date = '2026-12-10' order by attempts",
    [await h.user("carol@t"), await h.user("dave@t")]);
  assert.deepEqual(rows.map((r) => r.status), ["sent", "sent"]);

  // London 07:05 = 07:05 UTC
  telegram.clear();
  result = await runReminders({ rpc: h.rpc, telegram, now: new Date("2026-12-10T07:05:00Z") });
  assert.equal(result.sent, 1);
  const erinMessage = telegram.sent()[0].payload;
  assert.equal(Number(erinMessage.chat_id), 4001);
  assert.match(erinMessage.text, /Hi Erin! Today's exercise \(Thu 10 Dec\)/);
  assert.match(erinMessage.text, /<b>Squats<\/b>: <b>\d+<\/b> to go/);
  assert.match(erinMessage.text, /carried|30 due/);
});

test("reminder message content: target, carryover, completed and remaining", async () => {
  // Erin owes 30/day since her exercise started; check carry shows on a later day.
  telegram.clear();
  await h.pool.query("delete from public.reminder_deliveries where user_id = $1", [await h.user("erin@t")]);
  const result = await runReminders({ rpc: h.rpc, telegram, now: new Date("2026-12-11T07:05:00Z") });
  assert.equal(result.sent, 1);
  assert.match(telegram.sent()[0].payload.text, /Squats<\/b>: <b>\d+<\/b> to go · \d+ due \(30 today \+ \d+ carried\) · 0 done/);
});

test("webhook and scheduler endpoints check their secrets", async () => {
  const handler = createWebhookHandler({ bot, secret: "s3cret", log: { error() {} } });
  const body = JSON.stringify(update({ message: message({ from: stranger, chat: dm(stranger), text: "/help" }) }));
  const bad = await handler(new Request("https://x/", { method: "POST", body, headers: { "x-telegram-bot-api-secret-token": "nope" } }));
  assert.equal(bad.status, 401);
  const good = await handler(new Request("https://x/", { method: "POST", body, headers: { "x-telegram-bot-api-secret-token": "s3cret" } }));
  assert.equal(good.status, 200);

  // Unexpected failure → 500 so Telegram retries; the claim is released.
  const failing = createWebhookHandler({
    bot: createBot({ rpc: h.rpc, telegram: { call: async () => { throw new Error("network down"); } } }),
    secret: "s3cret", log: { error() {} },
  });
  const retryUpdate = update({ message: message({ from: carol, chat: groupC, text: "/today" }) });
  const failed = await failing(new Request("https://x/", { method: "POST", body: JSON.stringify(retryUpdate), headers: { "x-telegram-bot-api-secret-token": "s3cret" } }));
  assert.equal(failed.status, 500);
  telegram.clear();
  assert.equal((await bot.handleUpdate(retryUpdate)).status, "ok", "the retried update is processed");

  const reminders = createReminderHandler({ rpc: h.rpc, telegram, secret: "cron" });
  assert.equal((await reminders(new Request("https://x/", { method: "POST" }))).status, 401);
  assert.equal((await reminders(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer cron" } }))).status, 200);
});
