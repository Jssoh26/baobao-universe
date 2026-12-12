// End-to-end tests of the food (nutrition) Telegram bot: the real bot logic
// and the real database functions, with a mock Telegram API and a mock
// Anthropic client (no network, no API key, no cost).
// Run after supabase/tests/run.sh has created the database:
//   PGHOST=... PGPORT=... npm run test:nutrition
import test from "node:test";
import assert from "node:assert/strict";
import { createFoodBot, parseManualFood, isQuestion, draftCard } from "../../supabase/functions/_shared/food-bot.mjs";
import { createFoodAi, sanitizeResult, FOOD_SCHEMA } from "../../supabase/functions/_shared/food-ai.mjs";
import { createWebhookHandler } from "../../supabase/functions/_shared/telegram-bot.mjs";
import { createHarness, createMockTelegram, tgUser, dm, group, message, update, callback } from "../telegram/harness.mjs";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);

function createMockAnthropic() {
  const requests = [];
  const queue = [];
  return {
    requests,
    push(response) { queue.push(response); },
    pending: () => queue.length,
    beta: {
      messages: {
        async create(request) {
          requests.push(request);
          const next = queue.shift();
          if (!next) throw Object.assign(new Error("no mock response queued"), { status: 500 });
          if (next instanceof Error) throw next;
          return next;
        },
      },
    },
  };
}

const aiReply = (body, extra = {}) => ({
  model: "claude-opus-5-5",
  stop_reason: "end_turn",
  content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(body) }],
  ...extra,
});

const item = (name, calories, more = {}) => ({
  name, portion: null, grams: null, calories, protein_g: null, carbs_g: null, fat_g: null, sugar_g: null,
  fibre_g: null, sodium_mg: null, sat_fat_g: null, confidence: "medium", ...more,
});

const food = (items, more = {}) => ({
  intent: "food", meal: null, items, overall_confidence: "medium", notes: "Sauce amount guessed.", answer: "", ...more,
});

const h = createHarness();
const telegram = createMockTelegram();
telegram.downloads = [];
telegram.downloadFile = async (fileId) => {
  telegram.downloads.push(fileId);
  return { bytes: JPEG, path: `photos/${fileId}.jpg` };
};
const anthropic = createMockAnthropic();
const silent = { error() {} };
const ai = createFoodAi({ client: anthropic, log: silent });
const bot = createFoodBot({ rpc: h.rpc, telegram, ai, botUsername: "BaobaoFoodBot", log: silent });

const fern = tgUser(6101, "Fern", "fern");
const gus = tgUser(6102, "Gus", "gus");
const hal = tgUser(6201, "Hal", "hal");
const stranger = tgUser(6301, "Sam", "sam");
const groupF = group(-6100, "Fern & Gus");
const ids = {};
const k = (n) => Number(n).toLocaleString("en-US");

async function send(body, id) {
  telegram.clear();
  return bot.handleUpdate(update(body, id));
}

function photoMessage({ from, chat, caption }) {
  return {
    ...message({ from, chat, caption }),
    photo: [
      { file_id: `small-${from.id}`, file_unique_id: "s", width: 90, height: 90, file_size: 1500 },
      { file_id: `big-${from.id}`, file_unique_id: "b", width: 1280, height: 960, file_size: 180000 },
    ],
  };
}

const lastCall = (method) => telegram.calls.filter((c) => c.method === method).at(-1)?.payload;
const lastCardText = () => (lastCall("editMessageText") || lastCall("sendMessage"))?.text ?? "";
const keyboardData = (payload) => (payload?.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data);

async function entriesFor(email) {
  const { rows } = await h.pool.query(
    `select e.*, (select sum(calories) from public.food_items i where i.entry_id = e.id) as kcal,
            (select count(*) from public.food_items i where i.entry_id = e.id) as items
       from public.food_entries e where e.user_id = $1 and e.deleted_at is null order by e.created_at`, [await h.user(email)]);
  return rows;
}

async function pendingDraft(telegramId) {
  const { rows } = await h.pool.query(
    "select * from public.food_drafts where telegram_user_id = $1 order by created_at desc limit 1", [telegramId]);
  return rows[0];
}

// The bot's card message (for pressing its buttons).
const cardMessage = (chat, messageId) => ({ message_id: messageId, chat, date: Math.floor(Date.now() / 1000) });

test.after(() => h.end());

test("parsing and cleaning", () => {
  assert.deepEqual(parseManualFood("lunch chicken rice 600, iced tea 90 kcal"),
    { meal: "lunch", items: [{ name: "chicken rice", calories: 600 }, { name: "iced tea", calories: 90 }], complete: true });
  assert.equal(parseManualFood("2 eggs and toast").complete, false, "a description without calories goes to the AI");
  assert.equal(parseManualFood("eggs 2").complete, false, "a small bare number is a count, not calories");
  assert.deepEqual(parseManualFood("shake 30g protein 200 kcal").items[0], { name: "shake", calories: 200, protein_g: 30 });
  assert.ok(isQuestion("how much protein do I have left?"));
  assert.ok(!isQuestion("chicken rice and a teh tarik"));

  const cleaned = sanitizeResult({ intent: "food", items: [
    { name: " Rice ", calories: 99999, protein_g: -4, sodium_mg: "lots", confidence: "very" },
    { name: "", calories: 10 },
  ], overall_confidence: "sure" });
  assert.equal(cleaned.items.length, 1, "items without a name are dropped");
  assert.equal(cleaned.items[0].calories, 5000, "calories clamped to the database range");
  assert.equal(cleaned.items[0].protein_g, 0);
  assert.equal(cleaned.items[0].sodium_mg, null, "garbage becomes unknown, not 0");
  assert.equal(cleaned.items[0].confidence, null);
  assert.equal(cleaned.overall_confidence, "low");
  assert.equal(sanitizeResult({ intent: "food", items: [] }).intent, "unclear", "food with no items is unclear");

  const card = draftCard({ id: "x", items: [item("Rice", 200, { protein_g: 4 }), item("Mystery sauce", 80)], confidence: "low" }, "Fern");
  assert.match(card, /protein ≥4 g/, "a partly known total is marked as a minimum");
  assert.match(card, /sugar \?|Sugar \?/i, "unknown nutrients show ?, never 0");
  assert.match(card, /Nothing is saved until you tap Confirm/);
});

test("setup: two couples, a health profile, consent-based linking", async () => {
  await h.webRpc("nb-fern@t", "create_couple", { p_name: "F", p_timezone: "Asia/Singapore", p_display_name: "Fern" });
  const invite = (await h.asUser("nb-fern@t", "select token from public.create_couple_invite(72)"))[0].token;
  await h.webRpc("nb-gus@t", "accept_couple_invite", { p_token: invite, p_display_name: "Gus" });
  await h.webRpc("nb-hal@t", "create_couple", { p_name: "H", p_timezone: "Europe/London", p_display_name: "Hal" });
  await h.webRpc("nb-fern@t", "save_my_health_profile", { p: {
    birth_date: "1995-03-01", sex: "female", height_cm: 165, weight_kg: 60, activity_level: "moderate", goal: "maintain",
    allergies: ["peanuts"],
  } });

  await assert.rejects(h.webRpc("nb-fern@t", "create_food_bot_code", { p_purpose: "nutrition", p_consent: false }), /agree/);
  const fernCode = (await h.webRpc("nb-fern@t", "create_food_bot_code", { p_purpose: "nutrition", p_consent: true })).code;
  await send({ message: message({ from: fern, chat: dm(fern), text: `/start ${fernCode}` }) });
  assert.match(telegram.lastText(), /Linked! Hi Fern/);

  const exerciseCode = (await h.webRpc("nb-gus@t", "create_telegram_link_code", { p_purpose: "account" })).code;
  await send({ message: message({ from: gus, chat: dm(gus), text: `/start ${exerciseCode}` }) });
  assert.match(telegram.lastText(), /invalid, used or expired/, "an exercise-bot code does not link the food bot");

  const gusCode = (await h.webRpc("nb-gus@t", "create_food_bot_code", { p_purpose: "nutrition", p_consent: true })).code;
  await send({ message: message({ from: gus, chat: group(-1), text: `/link ${gusCode}` }) });
  assert.match(telegram.lastText(), /private chat/, "personal codes are refused in groups");
  await send({ message: message({ from: gus, chat: dm(gus), text: `/link ${gusCode}` }) });
  assert.match(telegram.lastText(), /Linked! Hi Gus/);

  const halCode = (await h.webRpc("nb-hal@t", "create_food_bot_code", { p_purpose: "nutrition", p_consent: true })).code;
  await send({ message: message({ from: hal, chat: dm(hal), text: `/start ${halCode}` }) });

  const groupCode = (await h.webRpc("nb-fern@t", "create_food_bot_code", { p_purpose: "nutrition_group", p_consent: true })).code;
  await send({ message: message({ from: fern, chat: groupF, text: `/linkgroup@BaobaoFoodBot ${groupCode}` }) });
  assert.match(telegram.lastText(), /now linked to <b>F<\/b>/);

  ids.target = (await h.webRpc("nb-fern@t", "get_my_health")).target.calories; // depends on age today
  const status = await h.webRpc("nb-fern@t", "my_food_bot_status");
  assert.equal(status.linked, true);
  assert.equal(status.group_linked, true);
});

test("strangers and other couples are turned away before any AI call", async () => {
  const before = anthropic.requests.length;
  await send({ message: photoMessage({ from: stranger, chat: dm(stranger) }) });
  assert.match(telegram.lastText(), /don't know you yet/);
  await send({ message: photoMessage({ from: hal, chat: groupF, caption: "/food" }) });
  assert.match(telegram.lastText(), /not linked to your couple space/);
  assert.equal(anthropic.requests.length, before, "no AI call for people who may not log here");
});

test("photo → estimate card → confirm saves once", async () => {
  anthropic.push(aiReply(food([
    item("Chicken rice", 600, { portion: "1 plate", grams: 380, protein_g: 32, carbs_g: 75, fat_g: 18, sodium_mg: 900 }),
    item("Iced lemon tea", 90, { sugar_g: 21, protein_g: 0, carbs_g: 22, fat_g: 0 }),
  ], { meal: "lunch", notes: "Oil in the rice is hard to judge." })));
  await send({ message: photoMessage({ from: fern, chat: dm(fern), caption: "lunch at the hawker centre" }) });

  const request = anthropic.requests.at(-1);
  assert.equal(request.model, "claude-opus-5-5");
  assert.deepEqual(request.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(request.fallbacks, "default");
  assert.equal(request.output_config.format.type, "json_schema");
  assert.deepEqual(request.output_config.format.schema, FOOD_SCHEMA);
  assert.equal(request.output_config.effort, "medium");
  assert.equal(request.messages[0].content[0].type, "image", "image comes before the text");
  assert.equal(request.messages[0].content[0].source.media_type, "image/jpeg");
  assert.match(request.messages[0].content[1].text, /Allergies: peanuts/, "profile allergies are given as context");
  assert.match(request.messages[0].content[1].text, /<message>\nlunch at the hawker centre/);
  assert.deepEqual(telegram.downloads.at(-1), `big-${fern.id}`, "the largest photo is read");

  const card = lastCall("editMessageText");
  assert.match(card.text, /Estimate for Fern/);
  assert.match(card.text, /Chicken rice \(1 plate, ~380 g\): <b>600 kcal<\/b>/);
  assert.match(card.text, /Total ≈ 690 kcal/);
  assert.match(card.text, /Confidence: 🟡 medium: Oil in the rice/);
  assert.match(card.text, /fibre \?/, "unknown fibre shows ?, not 0");
  const buttons = keyboardData(card);
  assert.equal(buttons.length, 3);
  assert.equal((await entriesFor("nb-fern@t")).length, 0, "nothing saved before Confirm");

  const draft = await pendingDraft(fern.id);
  ids.fernDraft = draft.id;
  ids.fernCardId = card.message_id;
  assert.equal(draft.file_id, `big-${fern.id}`, "only Telegram's file pointer is kept, never the photo");

  await send(callback(fern, cardMessage(dm(fern), card.message_id), `fd:ok:${draft.id}`));
  assert.match(lastCall("editMessageText").text, /Saved<\/b> lunch: Chicken rice, Iced lemon tea, <b>690 kcal/);
  assert.ok(lastCall("editMessageText").text.includes(`Today: <b>690</b> / ${k(ids.target)} kcal · <b>${k(ids.target - 690)} left`));
  assert.equal(lastCall("answerCallbackQuery").text, "Saved");

  await send(callback(fern, cardMessage(dm(fern), card.message_id), `fd:ok:${draft.id}`));
  assert.equal(lastCall("answerCallbackQuery").text, "Already saved");
  const entries = await entriesFor("nb-fern@t");
  assert.equal(entries.length, 1, "double-tapping Confirm saves once");
  assert.equal(Number(entries[0].kcal), 690);
  assert.equal(entries[0].source, "telegram");
  assert.equal(entries[0].ai_estimated, true);
  assert.equal((await pendingDraft(fern.id)).file_id, null, "photo pointer dropped after confirming");

  // Telegram retrying the same update does not run the AI again.
  const retry = update({ message: photoMessage({ from: fern, chat: dm(fern) }) });
  anthropic.push(aiReply(food([item("Toast", 150)])));
  await bot.handleUpdate(retry);
  const calls = anthropic.requests.length;
  assert.deepEqual(await bot.handleUpdate(retry), { status: "duplicate" });
  assert.equal(anthropic.requests.length, calls);
  await send(callback(fern, cardMessage(dm(fern), 1), `fd:no:${(await pendingDraft(fern.id)).id}`));
});

test("edit: half portion, remove an item, typed correction; discard saves nothing", async () => {
  anthropic.push(aiReply(food([
    item("Nasi lemak", 700, { protein_g: 20 }), item("Fried egg", 90, { protein_g: 6 }), item("Teh tarik", 160),
  ])));
  await send({ message: photoMessage({ from: gus, chat: dm(gus) }) });
  const draft = await pendingDraft(gus.id);
  const cardId = lastCall("editMessageText").message_id;
  const card = cardMessage(dm(gus), cardId);

  await send(callback(gus, card, `fd:ed:${draft.id}`));
  const editButtons = keyboardData(lastCall("editMessageText"));
  assert.ok(editButtons.includes(`fd:h:${draft.id}`) && editButtons.includes(`fd:r2:${draft.id}`) && editButtons.includes(`fd:t:${draft.id}`));

  await send(callback(gus, card, `fd:h:${draft.id}`));
  assert.match(lastCall("editMessageText").text, /Nasi lemak \(portion \(×½\)\): <b>350 kcal/);
  await send(callback(gus, card, `fd:r2:${draft.id}`));
  assert.doesNotMatch(lastCall("editMessageText").text, /Teh tarik/);
  assert.match(lastCall("editMessageText").text, /Total ≈ 395 kcal/);

  // Typed correction goes through the AI with the current items.
  await send(callback(gus, card, `fd:t:${draft.id}`));
  assert.match(telegram.lastText(), /reply with what to change/);
  anthropic.push(aiReply(food([item("Nasi lemak (no sambal)", 300, { protein_g: 10 }), item("Fried egg", 45, { protein_g: 3 })],
    { overall_confidence: "high", notes: "Adjusted for no sambal." })));
  await send({ message: message({ from: gus, chat: dm(gus), text: "no sambal" }) });
  const revise = anthropic.requests.at(-1);
  assert.match(revise.messages[0].content[0].text, /<current_items>[\s\S]*Nasi lemak/);
  assert.match(revise.messages[0].content[0].text, /<message>\nno sambal/);
  assert.match(telegram.lastText(), /no sambal\): <b>300 kcal/);
  assert.match(telegram.lastText(), /Confidence: 🟢 high/);

  await send(callback(gus, cardMessage(dm(gus), 1), `fd:no:${draft.id}`));
  assert.match(lastCall("editMessageText").text, /Discarded. Nothing was saved/);
  assert.equal((await entriesFor("nb-gus@t")).length, 0);
  await send(callback(gus, card, `fd:ok:${draft.id}`));
  assert.match(lastCall("answerCallbackQuery").text, /discarded/);
});

test("group: only addressed photos, attributed to the sender, partner cannot confirm", async () => {
  const before = anthropic.requests.length;
  await send({ message: photoMessage({ from: gus, chat: groupF }) });
  assert.equal(telegram.calls.length, 0, "an ordinary group photo is ignored");
  assert.equal(anthropic.requests.length, before);

  anthropic.push(aiReply(food([item("Laksa", 550, { protein_g: 22 })], { overall_confidence: "low" })));
  await send({ message: photoMessage({ from: gus, chat: groupF, caption: "/food@BaobaoFoodBot dinner" }) });
  const card = lastCall("editMessageText");
  assert.match(card.text, /Estimate for Gus<\/b> · dinner/);
  const draft = await pendingDraft(gus.id);
  assert.equal(draft.chat_id, String(groupF.id));

  await send(callback(fern, cardMessage(groupF, card.message_id), `fd:ok:${draft.id}`));
  assert.match(lastCall("answerCallbackQuery").text, /Only the person who sent this/);
  assert.equal(lastCall("answerCallbackQuery").show_alert, true);
  assert.equal((await entriesFor("nb-gus@t")).length, 0, "the partner's tap saved nothing");

  await send(callback(gus, cardMessage(groupF, card.message_id), `fd:ok:${draft.id}`));
  const entries = await entriesFor("nb-gus@t");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].meal, "dinner");

  await send({ message: message({ from: fern, chat: groupF, text: "/today" }) });
  assert.match(telegram.lastText(), /Today, Fern/, "/today in the group shows the sender's own day");
  assert.doesNotMatch(telegram.lastText(), /Laksa/);
});

test("AI outages, refusals, not-food and missing key all fall back to manual logging", async () => {
  anthropic.push(Object.assign(new Error("Internal server error"), { status: 529 }));
  await send({ message: photoMessage({ from: hal, chat: dm(hal) }) });
  assert.match(lastCall("editMessageText").text, /couldn't reach the food AI[\s\S]*\/food chicken rice 600/);

  anthropic.push(aiReply({}, { stop_reason: "refusal", content: [] }));
  await send({ message: photoMessage({ from: hal, chat: dm(hal) }) });
  assert.match(lastCall("editMessageText").text, /couldn't estimate that one/);

  anthropic.push(aiReply({ intent: "not_food", meal: null, items: [], overall_confidence: "low", notes: "", answer: "" }));
  await send({ message: photoMessage({ from: hal, chat: dm(hal) }) });
  assert.match(lastCall("editMessageText").text, /couldn't spot food/);
  assert.equal(await pendingDraft(hal.id), undefined, "no draft for failed estimates");

  const before = anthropic.requests.length;
  await send({ message: message({ from: hal, chat: dm(hal), text: "/food breakfast porridge 250, kopi 90 kcal 2p" }) });
  assert.match(telegram.lastText(), /Saved breakfast: <b>340 kcal<\/b> · protein 2 g/);
  assert.match(telegram.lastText(), /No target yet/, "no profile: says so instead of inventing a target");
  assert.equal(anthropic.requests.length, before, "typed numbers need no AI");

  const offline = createFoodBot({ rpc: h.rpc, telegram, ai: createFoodAi({ client: null }), log: silent });
  telegram.clear();
  await offline.handleUpdate(update({ message: photoMessage({ from: hal, chat: dm(hal) }) }));
  assert.match(telegram.lastText(), /aren't switched on yet[\s\S]*\/food/);
  assert.equal(anthropic.requests.length, before);
  // Free setup (no AI key): /help only offers what works, typed numbers.
  telegram.clear();
  await offline.handleUpdate(update({ message: message({ from: hal, chat: dm(hal), text: "/help" }) }));
  assert.match(telegram.lastText(), /own numbers[\s\S]*Photo estimates aren't switched on/);
  assert.doesNotMatch(telegram.lastText(), /Send a photo of your meal|how much protein/);
  telegram.clear();
  await bot.handleUpdate(update({ message: message({ from: hal, chat: dm(hal), text: "/help" }) }));
  assert.match(telegram.lastText(), /Send a photo of your meal/, "with a key, /help offers photos");
  assert.deepEqual(parseManualFood("breakfast eggs 140 12p, toast 160"), {
    meal: "breakfast", complete: true,
    items: [{ name: "eggs", calories: 140, protein_g: 12 }, { name: "toast", calories: 160 }],
  }, "the example in the free /help works");
});

test("rate limit stops AI calls per person", async () => {
  const halId = await h.user("nb-hal@t");
  await h.pool.query("insert into public.nutrition_ai_usage (user_id) select $1 from generate_series(1, 12)", [halId]);
  const before = anthropic.requests.length;
  await send({ message: photoMessage({ from: hal, chat: dm(hal) }) });
  assert.match(telegram.lastText(), /wait a little/);
  assert.equal(anthropic.requests.length, before);
  await h.pool.query("delete from public.nutrition_ai_usage where user_id = $1", [halId]);
});

test("text descriptions, questions and read-only commands", async () => {
  anthropic.push(aiReply(food([item("Kaya toast", 300, { protein_g: 7 }), item("Soft-boiled eggs", 140, { protein_g: 12 })])));
  await send({ message: message({ from: fern, chat: dm(fern), text: "kaya toast set with 2 eggs" }) });
  assert.equal(anthropic.requests.at(-1).messages[0].content[0].type, "text", "no image for a description");
  assert.match(telegram.lastText(), /Kaya toast[\s\S]*Total ≈ 440 kcal/);
  const draft = await pendingDraft(fern.id);
  await send(callback(fern, cardMessage(dm(fern), 1), `fd:ok:${draft.id}`));

  await send({ message: message({ from: fern, chat: dm(fern), text: "how many calories do I have left?" }) });
  assert.ok(telegram.lastText().includes(`Today: <b>1,130</b> / ${k(ids.target)} kcal · <b>${k(ids.target - 1130)} left`));
  await send({ message: message({ from: fern, chat: dm(fern), text: "/protein" }) });
  assert.match(telegram.lastText(), /Protein: 51 \/ 72 g \(21 to go\)/);

  anthropic.push(aiReply({ intent: "question", meal: null, items: [], overall_confidence: "high", notes: "",
    answer: "A bowl of yong tau foo with soup fits your remaining 920 kcal well." }));
  await send({ message: message({ from: fern, chat: dm(fern), text: "what should I have for dinner?" }) });
  const ask = anthropic.requests.at(-1).messages[0].content[0].text;
  assert.ok(ask.includes(`"remaining_kcal":${ids.target - 1130}`), "the day's numbers are given to the AI");
  assert.match(telegram.lastText(), /yong tau foo[\s\S]*not medical advice/);

  await send({ message: message({ from: fern, chat: dm(fern), text: "/today" }) });
  assert.match(telegram.lastText(), /Protein: 51 \/ 72 g/);
  assert.match(telegram.lastText(), /Water: not logged/, "missing water is 'not logged', not 0");
  await send({ message: message({ from: fern, chat: dm(fern), text: "/history" }) });
  assert.ok(telegram.lastText().includes(`<b>1,130</b> / ${k(ids.target)} kcal`));
  assert.match(telegram.lastText(), /not logged/);
  await send({ message: message({ from: fern, chat: dm(fern), text: "/targets" }) });
  assert.ok(telegram.lastText().includes(`Calories: <b>${k(ids.target)} kcal</b>`));
  assert.match(telegram.lastText(), /Mifflin-St Jeor/);
});

test("/edit: remove with confirmation, fix with a new estimate", async () => {
  await send({ message: message({ from: fern, chat: dm(fern), text: "/edit" }) });
  const list = lastCall("sendMessage");
  const [fixData, removeData] = keyboardData(list);
  assert.match(fixData, /^fe:fx:/);

  await send(callback(gus, cardMessage(dm(fern), list.message_id), removeData));
  assert.match(lastCall("answerCallbackQuery").text, /not one of your recent meals|don't know|chat/i, "partner cannot remove Fern's meal");

  // Fix the newest meal (kaya toast, 440) to a smaller portion.
  anthropic.push(aiReply(food([item("Kaya toast", 150, { protein_g: 4 }), item("Soft-boiled eggs", 140, { protein_g: 12 })])));
  await send(callback(fern, cardMessage(dm(fern), list.message_id), fixData));
  assert.match(telegram.lastText(), /what should change/);
  await send({ message: message({ from: fern, chat: dm(fern), text: "only one slice of toast" }) });
  assert.match(telegram.lastText(), /New estimate for Fern[\s\S]*Confirm to replace/);
  const replace = await pendingDraft(fern.id);
  await send(callback(fern, cardMessage(dm(fern), 1), `fd:ok:${replace.id}`));
  const entries = await entriesFor("nb-fern@t");
  assert.equal(entries.length, 2, "fixing replaces the meal instead of adding one");
  assert.deepEqual(entries.map((e) => Number(e.kcal)).sort((a, b) => a - b), [290, 690]);

  await send({ message: message({ from: fern, chat: dm(fern), text: "/edit" }) });
  const removeOld = keyboardData(lastCall("sendMessage"))[3];
  await send(callback(fern, cardMessage(dm(fern), 1), removeOld));
  assert.match(telegram.lastText(), /^Remove lunch/);
  await send(callback(fern, cardMessage(dm(fern), 1), removeOld.replace("fe:rm:", "fe:ry:")));
  assert.equal(lastCall("answerCallbackQuery").text, "Removed");
  assert.equal((await entriesFor("nb-fern@t")).length, 1);
});

test("webhook rejects requests without Telegram's secret", async () => {
  const handler = createWebhookHandler({ bot, secret: "s3cret", log: silent });
  const bad = await handler(new Request("https://x/", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "nope" }, body: "{}" }));
  assert.equal(bad.status, 401);
  const good = await handler(new Request("https://x/", {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": "s3cret" },
    body: JSON.stringify(update({ message: message({ from: fern, chat: dm(fern), text: "/help" }) })),
  }));
  assert.equal(good.status, 200);
});

test("unlinking on the website stops the bot for that person", async () => {
  await h.webRpc("nb-hal@t", "unlink_my_food_bot");
  await send({ message: message({ from: hal, chat: dm(hal), text: "/today" }) });
  assert.match(telegram.lastText(), /don't know you yet/);
  assert.equal(anthropic.pending(), 0, "every queued AI reply was used");
});
