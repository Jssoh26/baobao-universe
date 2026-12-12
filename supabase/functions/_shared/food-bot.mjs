// The food (nutrition) Telegram bot. Separate from the exercise bot: its own
// token, webhook, links and update log. Pure and dependency-injected:
//
//   rpc(name, args)             service-role Postgres functions (nb_*)
//   telegram.call(method, p)    Telegram Bot API
//   telegram.downloadFile(id)   reads a photo into memory
//   ai                          createFoodAi(...) or null when no API key is set
//
// Rules enforced by the database, not here: who is linked, which chats they
// may use, that only the sender of a photo can confirm/edit/discard its
// estimate, and validation of every number before it is saved.

import { escapeHtml } from "./exercise-format.mjs";
import { isUserError, parseCommand, userMessage } from "./telegram-bot.mjs";
import { bytesToBase64, imageMediaType } from "./telegram-api.mjs";
import { sanitizeItems } from "./food-ai.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MEALS = ["breakfast", "lunch", "dinner", "snack"];
const NUMERIC = ["grams", "calories", "protein_g", "carbs_g", "fat_g", "sugar_g", "fibre_g", "sodium_mg", "sat_fat_g"];
const CONFIDENCE_ICON = { high: "🟢", medium: "🟡", low: "🟠" };

export const FOOD_HELP = [
  "🥗 <b>Baobao food bot</b>",
  "",
  "📸 Send a photo of your meal: I'll estimate calories and nutrients, then you <b>Confirm</b>, <b>Edit</b> or <b>Discard</b>. Nothing is saved until you confirm.",
  "✍️ Or describe it: <code>/food 2 eggs and toast</code>",
  "🔢 Or type your own numbers: <code>/food lunch chicken rice 600, iced tea 90</code>",
  "",
  "/today: your calories, macros, water and exercise today",
  "/calories: calories left today",
  "/protein: protein so far",
  "/history: the last 7 days",
  "/targets: your daily targets",
  "/edit: fix or remove a recent meal",
  "/cancel: stop what we're doing",
  "",
  "You can also ask things like <i>how much protein do I have left?</i>",
  "In your couple group, send photos with the caption <code>/food</code> (or reply to me). I only ever show the sender's own numbers.",
  "",
  "<i>Numbers are estimates, not medical advice.</i>",
].join("\n");

// When no AI key is set (the free setup), only typed numbers work: say so.
export const FOOD_HELP_TYPED = [
  "🥗 <b>Baobao food bot</b>",
  "",
  "🔢 Log a meal with your own numbers (kcal):",
  "<code>/food lunch chicken rice 600, iced tea 90</code>",
  "Add protein with <code>p</code>: <code>/food breakfast eggs 140 12p, toast 160</code>",
  "",
  "/today: your calories, macros, water and exercise today",
  "/calories: calories left today",
  "/protein: protein so far",
  "/history: the last 7 days",
  "/targets: your daily targets",
  "/edit: fix or remove a recent meal",
  "/cancel: stop what we're doing",
  "",
  "📸 Photo estimates aren't switched on, so type meals as above (or use the Food tracker on the website).",
  "In your couple group, use <code>/food</code> the same way. I only ever show the sender's own numbers.",
  "",
  "<i>Numbers are estimates, not medical advice.</i>",
].join("\n");

// ------------------------------------------------------------ formatting

export function fmt(value, digits = 0) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "?";
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

// Sum of a nutrient; null when no item has it, flagged when only some do.
export function sumNutrient(items, key) {
  const known = items.filter((i) => i[key] !== null && i[key] !== undefined);
  if (!known.length) return { value: null, partial: false };
  return { value: known.reduce((s, i) => s + Number(i[key]), 0), partial: known.length < items.length };
}

function total(items, key, unit = "g", digits = 0) {
  const { value, partial } = sumNutrient(items, key);
  if (value === null) return "?";
  return `${partial ? "≥" : ""}${fmt(value, digits)}${unit ? ` ${unit}` : ""}`;
}

function itemLine(item) {
  const portion = [item.portion, item.grams ? `~${fmt(item.grams)} g` : null].filter(Boolean).join(", ");
  const macros = `P ${fmt(item.protein_g)} · C ${fmt(item.carbs_g)} · F ${fmt(item.fat_g)} g`;
  return `• ${escapeHtml(item.name)}${portion ? ` (${escapeHtml(portion)})` : ""}: <b>${fmt(item.calories)} kcal</b> · ${macros}` +
    (item.confidence ? ` ${CONFIDENCE_ICON[item.confidence]}` : "");
}

export function draftCard(draft, ownerName) {
  const items = draft.items || [];
  const lines = [
    `🍽 <b>${draft.replaces_entry_id ? "New estimate" : "Estimate"}${ownerName ? ` for ${escapeHtml(ownerName)}` : ""}</b>` +
      (draft.meal ? ` · ${draft.meal}` : ""),
    ...items.map(itemLine),
    "",
    `<b>Total ≈ ${total(items, "calories", "kcal")}</b> · protein ${total(items, "protein_g")} · carbs ${total(items, "carbs_g")} · fat ${total(items, "fat_g")}`,
    `Sugar ${total(items, "sugar_g")} · fibre ${total(items, "fibre_g")} · sodium ${total(items, "sodium_mg", "mg")} · sat. fat ${total(items, "sat_fat_g")}`,
  ];
  if (draft.confidence) {
    lines.push(`Confidence: ${CONFIDENCE_ICON[draft.confidence]} ${draft.confidence}${draft.notes ? `: ${escapeHtml(draft.notes)}` : ""}`);
  } else if (draft.notes) {
    lines.push(escapeHtml(draft.notes));
  }
  lines.push("", draft.replaces_entry_id
    ? "<i>Confirm to replace the saved meal with this.</i>"
    : "<i>An estimate, not a measurement. Nothing is saved until you tap Confirm.</i>");
  return lines.join("\n");
}

const mainKeyboard = (id) => ({
  inline_keyboard: [[
    { text: "✅ Confirm", callback_data: `fd:ok:${id}` },
    { text: "✏️ Edit", callback_data: `fd:ed:${id}` },
    { text: "🗑 Discard", callback_data: `fd:no:${id}` },
  ]],
});

const editKeyboard = (draft) => ({
  inline_keyboard: [
    [
      { text: "½ portion", callback_data: `fd:h:${draft.id}` },
      { text: "1½ portions", callback_data: `fd:d:${draft.id}` },
    ],
    ...(draft.items.length > 1
      ? draft.items.slice(0, 8).map((item, i) => [{ text: `➖ Remove ${item.name}`.slice(0, 60), callback_data: `fd:r${i}:${draft.id}` }])
      : []),
    [{ text: "✍️ Type a correction", callback_data: `fd:t:${draft.id}` }],
    [{ text: "⬅️ Back", callback_data: `fd:bk:${draft.id}` }],
  ],
});

// Calories line for one day (the sender's own).
export function calorieLine(day) {
  if (!day) return "";
  const eaten = day.consumed?.calories;
  const target = day.target?.calories;
  if (target === undefined || target === null) {
    return eaten === undefined || eaten === null
      ? "Nothing logged yet today. Set up your profile on the website (Health → Profile) for a daily target."
      : `Today: <b>${fmt(eaten)} kcal</b> eaten. No target yet: set up your profile on the website (Health → Profile).`;
  }
  const budget = day.budget_kcal ?? target;
  const burned = day.count_exercise && Number(day.burned_kcal) > 0 ? ` (${fmt(target)} + ${fmt(day.burned_kcal)} burned)` : "";
  if (eaten === undefined || eaten === null) return `Nothing logged yet today. Target: <b>${fmt(budget)} kcal</b>${burned}.`;
  const remaining = Number(day.remaining_kcal);
  const rest = remaining >= 0 ? `<b>${fmt(remaining)} left</b>` : `${fmt(-remaining)} above target`;
  return `Today: <b>${fmt(eaten)}</b> / ${fmt(budget)} kcal${burned} · ${rest}`;
}

function nutrientLine(label, eaten, target, unit, kind = "goal") {
  if (eaten === null || eaten === undefined) return `${label}: not logged${target ? ` (target ${fmt(target)} ${unit})` : ""}`;
  if (!target) return `${label}: ${fmt(eaten)} ${unit}`;
  if (kind === "limit") return `${label}: ${fmt(eaten)} / max ${fmt(target)} ${unit}${Number(eaten) > Number(target) ? " (above)" : ""}`;
  const left = Number(target) - Number(eaten);
  return `${label}: ${fmt(eaten)} / ${fmt(target)} ${unit}${left > 0 ? ` (${fmt(left)} to go)` : " ✅"}`;
}

export function todayText(result) {
  const day = result.day || {};
  const c = day.consumed || {};
  const t = day.target || {};
  const lines = [`📊 <b>Today, ${escapeHtml(day.display_name || "you")}</b>`, calorieLine(day), ""];
  if (day.consumed) {
    lines.push(
      nutrientLine("Protein", c.protein_g, t.protein_g, "g"),
      nutrientLine("Carbs", c.carbs_g, t.carbs_g, "g"),
      nutrientLine("Fat", c.fat_g, t.fat_g, "g"),
      nutrientLine("Fibre", c.fibre_g, t.fibre_g, "g"),
      nutrientLine("Sugar", c.sugar_g, t.sugar_max_g, "g", "limit"),
      nutrientLine("Sodium", c.sodium_mg, t.sodium_max_mg, "mg", "limit"),
    );
    const unknown = Math.max(c.protein_unknown || 0, c.carbs_unknown || 0, c.fat_unknown || 0);
    if (unknown) lines.push(`<i>${unknown} item${unknown === 1 ? " has" : "s have"} no macro estimate, so totals may be low.</i>`);
  }
  lines.push(nutrientLine("💧 Water", day.water_ml, t.water_ml, "ml"));
  const activities = day.activities || [];
  if (activities.length) {
    lines.push(`🏃 Exercise: ${activities.length} logged · ~${fmt(day.burned_kcal)} kcal burned` +
      (day.count_exercise ? " (added to your budget)" : " (not added to your budget)"));
  }
  const entries = day.entries || [];
  if (entries.length) {
    lines.push("", ...entries.map((e) => `• ${e.meal}: ${fmt(e.calories)} kcal${e.ai_estimated ? " (estimate)" : ""}` +
      (e.items?.length ? `, ${escapeHtml(e.items.map((i) => i.name).join(", ")).slice(0, 80)}` : "")));
  }
  return lines.join("\n");
}

function shortDate(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function historyText(result) {
  const lines = ["🗓 <b>Last 7 days</b>"];
  for (const d of result.days || []) {
    if (!d.consumed) {
      lines.push(`${shortDate(d.date)}: not logged`);
      continue;
    }
    const target = d.target ? ` / ${fmt(d.target)}` : "";
    lines.push(`${shortDate(d.date)}: <b>${fmt(d.consumed.calories)}</b>${target} kcal · P ${fmt(d.consumed.protein_g)} g` +
      (Number(d.burned) > 0 ? ` · 🏃 ${fmt(d.burned)} kcal` : ""));
  }
  lines.push("", "<i>“Not logged” means no meals were recorded, not zero calories.</i>");
  return lines.join("\n");
}

export function targetsText(result, appUrl = "") {
  const t = result.day?.target;
  if (!t) {
    return "🎯 No targets yet. Fill in your health profile on the website (Health → Profile) and I'll estimate them, or set your own." +
      (appUrl ? `\n${escapeHtml(appUrl)}` : "");
  }
  const lines = [
    "🎯 <b>Your daily targets</b>",
    `Calories: <b>${fmt(t.calories)} kcal</b>`,
    `Protein ${fmt(t.protein_g)} g · carbs ${fmt(t.carbs_g)} g · fat ${fmt(t.fat_g)} g`,
    `Fibre ${fmt(t.fibre_g)} g · sugar under ${fmt(t.sugar_max_g)} g · sodium under ${fmt(t.sodium_max_mg)} mg`,
    `Water ${fmt(t.water_ml)} ml`,
    "",
    t.source === "manual"
      ? "You set these yourself."
      : `Estimated from your profile (Mifflin-St Jeor${t.bmr ? `: BMR ≈ ${fmt(t.bmr)}, maintenance ≈ ${fmt(t.tdee)} kcal` : ""}).`,
    "Change them on the website: Health → Profile. <i>Estimates, not medical advice.</i>",
  ];
  return lines.join("\n");
}

// ------------------------------------------------------------ parsing

// "lunch chicken rice 600, iced tea 90 kcal 0p" ->
//   { meal: "lunch", items: [{ name, calories, protein_g? }], complete: true }
// complete=false when any part has no calories (then the AI estimates).
export function parseManualFood(text) {
  let rest = String(text || "").trim();
  let meal = null;
  const first = rest.split(/\s+/)[0]?.toLowerCase().replace(/[:,]$/, "");
  if (MEALS.includes(first)) {
    meal = first;
    rest = rest.slice(rest.split(/\s+/)[0].length).trim();
  }
  const parts = rest.split(/\s*(?:,|;|\n|\+)\s*/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { meal, items: [], complete: false };
  const items = parts.map((part) => {
    let protein = null;
    let source = part.replace(/(\d+(?:\.\d+)?)\s*g?\s*(?:p|protein)\b/i, (_, n) => {
      protein = Number(n);
      return " ";
    });
    const kcal = source.match(/(\d+(?:\.\d+)?)\s*(?:kcal|cal|calories)\b/i) || source.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*$/);
    // A bare number counts as calories only when it is plausibly calories
    // ("rice 300"), not a count ("eggs 2").
    if (!kcal || (!/[a-z]/i.test(kcal[0]) && Number(kcal[1]) < 20)) return { name: part, calories: null };
    source = source.replace(kcal[0], " ");
    const name = source.replace(/\s+/g, " ").replace(/[-–:]\s*$/, "").trim();
    return { name: name || "Food", calories: Number(kcal[1]), ...(protein !== null ? { protein_g: protein } : {}) };
  });
  return { meal, items, complete: items.every((i) => i.calories !== null && i.name) };
}

export function isQuestion(text) {
  return /\?\s*$/.test(text) ||
    /^(how|what|whats|what's|can|could|should|shall|is|am|are|do|does|did|any|which|when|why|will)\b/i.test(text.trim());
}

function largestPhoto(message) {
  if (message.photo?.length) {
    return [...message.photo].sort((a, b) => (b.file_size || b.width * b.height) - (a.file_size || a.width * a.height))
      .find((p) => !p.file_size || p.file_size <= 5 * 1024 * 1024) || message.photo[0];
  }
  if (message.document?.mime_type?.startsWith("image/")) return message.document;
  return null;
}

export function scaleItems(items, factor) {
  return sanitizeItems(items.map((item) => {
    const scaled = { ...item };
    for (const key of NUMERIC) if (scaled[key] !== null && scaled[key] !== undefined) scaled[key] = Number(scaled[key]) * factor;
    const base = String(item.portion || "").replace(/\s*\(×[\d.½]+\)$/, "");
    scaled.portion = `${base || "portion"} (×${factor === 0.5 ? "½" : factor})`;
    return scaled;
  }));
}

function localTime(timezone) {
  try {
    return new Date().toLocaleString("en-GB", { timeZone: timezone || "UTC", weekday: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return null;
  }
}

const AI_FALLBACK = {
  not_configured: "Photo estimates aren't switched on yet.",
  unavailable: "I couldn't reach the food AI just now.",
  busy: "The food AI is busy right now.",
  refused: "I couldn't estimate that one.",
  bad_image: "I couldn't read that image.",
  too_large: "That photo is too large (5 MB max).",
  format: "I can read JPEG, PNG or WebP photos.",
};

function fallbackText(reason) {
  return `${AI_FALLBACK[reason] || AI_FALLBACK.unavailable} You can still log it with your own numbers: ` +
    "<code>/food chicken rice 600, iced tea 90</code>";
}

// ------------------------------------------------------------ the bot

export function createFoodBot({ rpc, telegram, ai = null, botUsername = "", appUrl = "", log = console }) {
  const mention = botUsername ? new RegExp(`@${botUsername}\\b`, "ig") : null;
  const help = () => (ai?.configured ? FOOD_HELP : FOOD_HELP_TYPED);

  async function send(chatId, text, extra = {}) {
    return telegram.call("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  const replyTo = (message, text, extra = {}) =>
    send(message.chat.id, text, {
      reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
      ...extra,
    });

  async function edit(chatId, messageId, text, replyMarkup) {
    try {
      await telegram.call("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return messageId;
    } catch (error) {
      if (/not modified/i.test(error?.message || "")) return messageId;
      const sent = await send(chatId, text, replyMarkup ? { reply_markup: replyMarkup } : {});
      return sent?.message_id;
    }
  }

  const actorFor = (from, chat) =>
    rpc("nb_actor", { p_telegram_user_id: from.id, p_chat_id: chat.id, p_chat_type: chat.type });

  const aiContext = (actor, today = null) => ({
    diet: actor.diet || [],
    allergies: actor.allergies || [],
    local_time: localTime(actor.timezone),
    ...(today ? { today } : {}),
  });

  // Checks the per-person limit before any AI call; returns a reason or null.
  async function aiBlocked(actor) {
    if (!ai?.configured) return "not_configured";
    const allowance = await rpc("nb_ai_allow", { p_user_id: actor.user_id });
    if (!allowance?.allowed) return allowance?.reason === "day" ? "day_limit" : "hour_limit";
    return null;
  }

  function blockedText(reason) {
    if (reason === "day_limit") return "You've used today's 50 AI estimates. You can still log with your own numbers: <code>/food rice 300</code>";
    if (reason === "hour_limit") return "That's a lot of estimates in an hour: please wait a little. You can still log with your own numbers: <code>/food rice 300</code>";
    return fallbackText(reason);
  }

  async function showDraft(chatId, draft, ownerName, messageId = null) {
    const text = draftCard(draft, ownerName);
    const id = messageId
      ? await edit(chatId, messageId, text, mainKeyboard(draft.id))
      : (await send(chatId, text, { reply_markup: mainKeyboard(draft.id) }))?.message_id;
    if (id) await rpc("nb_set_draft_message", { p_draft_id: draft.id, p_reply_message_id: id });
    return id;
  }

  // ------------------------------------------------------------ linking

  async function linkAccount(message, code) {
    if (message.chat.type !== "private") {
      return replyTo(message, "Please send your personal link code to me in a private chat, not in a group.");
    }
    const result = await rpc("nb_link_account", {
      p_code: code,
      p_telegram_user_id: message.from.id,
      p_username: message.from.username ?? null,
      p_first_name: message.from.first_name ?? null,
    });
    return replyTo(message, `🔗 Linked! Hi ${escapeHtml(result.display_name || message.from.first_name)}.\n\n${help()}`);
  }

  async function linkGroup(message, code) {
    if (!["group", "supergroup"].includes(message.chat.type)) {
      return replyTo(message, "Post <code>/linkgroup CODE</code> inside your private couple group.");
    }
    if (!code) return replyTo(message, "Usage: <code>/linkgroup CODE</code> (make a group code on the website: Health → Food → Food bot).");
    const result = await rpc("nb_link_group", {
      p_code: code,
      p_telegram_user_id: message.from.id,
      p_chat_id: message.chat.id,
      p_chat_title: message.chat.title ?? null,
    });
    return replyTo(message, `💞 This group is now linked to <b>${escapeHtml(result.couple_name)}</b> for food logging.\n` +
      "Each of you must link your own account in a private chat with me first. Send meal photos here with the caption <code>/food</code>.");
  }

  // ------------------------------------------------------------ logging

  async function photoFood(message, hint) {
    const actor = await actorFor(message.from, message.chat);
    const blocked = await aiBlocked(actor);
    if (blocked) return replyTo(message, blockedText(blocked));
    const photo = largestPhoto(message);
    const status = await replyTo(message, "🔍 Looking at your food…");
    const statusId = status?.message_id;

    let image;
    try {
      const { bytes } = await telegram.downloadFile(photo.file_id);
      const mediaType = imageMediaType(bytes);
      if (!mediaType) return edit(message.chat.id, statusId, fallbackText("format"));
      image = { data: bytesToBase64(bytes), mediaType };
    } catch (error) {
      log.error?.("food photo download failed", error?.message);
      return edit(message.chat.id, statusId, fallbackText(error?.tooLarge ? "too_large" : "unavailable"));
    }

    const answer = await ai.estimate({ image, text: hint, context: aiContext(actor) });
    image = null; // the photo is not kept
    if (!answer.ok) return edit(message.chat.id, statusId, fallbackText(answer.reason));
    const result = answer.result;
    if (result.intent !== "food") {
      return edit(message.chat.id, statusId,
        "🤔 I couldn't spot food or drink in that photo. Try a clearer photo from above, or describe it: <code>/food 2 eggs and toast</code>");
    }
    const draft = await rpc("nb_create_draft", {
      p_telegram_user_id: message.from.id,
      p_chat_id: message.chat.id,
      p_chat_type: message.chat.type,
      p_message_id: message.message_id,
      p_source_key: `photo:${message.chat.id}:${message.message_id}`,
      p_source: "photo",
      p_file_id: photo.file_id,
      p_caption: hint || null,
      p_items: result.items,
      p_meal: parseManualFood(hint || "").meal || result.meal,
      p_confidence: result.overall_confidence,
      p_notes: result.notes,
      p_eaten_at: new Date((message.date || Date.now() / 1000) * 1000).toISOString(),
    });
    return showDraft(message.chat.id, draft, actor.display_name, statusId);
  }

  async function savedReply(message, result) {
    const entry = result.entry;
    return replyTo(message,
      `✅ Saved ${entry.meal}: <b>${fmt(entry.calories)} kcal</b>` +
      (entry.protein_g !== null && entry.protein_g !== undefined ? ` · protein ${fmt(entry.protein_g, 1)} g` : "") +
      (entry.duplicate ? " (already saved)" : "") + `\n${calorieLine(result.day)}`);
  }

  // A text description: typed numbers are saved directly; anything without
  // numbers is estimated by the AI and shown for confirmation.
  async function textFood(message, text, { actor = null } = {}) {
    const parsed = parseManualFood(text);
    if (parsed.complete) {
      const result = await rpc("nb_log_manual", {
        p_telegram_user_id: message.from.id,
        p_chat_id: message.chat.id,
        p_chat_type: message.chat.type,
        p_message_id: message.message_id,
        p_items: sanitizeItems(parsed.items),
        p_meal: parsed.meal,
        p_note: null,
        p_eaten_at: new Date((message.date || Date.now() / 1000) * 1000).toISOString(),
      });
      return savedReply(message, result);
    }
    actor = actor || await actorFor(message.from, message.chat);
    const blocked = await aiBlocked(actor);
    if (blocked) return replyTo(message, blockedText(blocked));
    const answer = await ai.estimate({ text, context: aiContext(actor) });
    if (!answer.ok) return replyTo(message, fallbackText(answer.reason));
    if (answer.result.intent !== "food") {
      return replyTo(message, "🤔 I couldn't work out a food from that. Try <code>/food 2 eggs and toast</code> or send a photo.");
    }
    return createTextDraft(message, actor, answer.result, text, `text:${message.chat.id}:${message.message_id}`, parsed.meal);
  }

  async function createTextDraft(message, actor, result, text, sourceKey, meal = null, replaces = null) {
    const draft = await rpc("nb_create_draft", {
      p_telegram_user_id: message.from.id,
      p_chat_id: message.chat.id,
      p_chat_type: message.chat.type,
      p_message_id: message.message_id,
      p_source_key: sourceKey,
      p_source: "text",
      p_file_id: null,
      p_caption: text,
      p_items: result.items,
      p_meal: meal || result.meal,
      p_confidence: result.overall_confidence,
      p_notes: result.notes,
      p_eaten_at: new Date((message.date || Date.now() / 1000) * 1000).toISOString(),
      p_replaces_entry_id: replaces,
    });
    return showDraft(message.chat.id, draft, actor.display_name);
  }

  async function startFood(message, args) {
    if (largestPhoto(message)) return photoFood(message, args);
    if (args) return textFood(message, args);
    if (message.chat.type === "private") {
      await rpc("nb_session_set", { p_telegram_user_id: message.from.id, p_step: "await_food", p_data: { chat_id: message.chat.id } });
      return replyTo(message, "📸 Send a photo of your meal, or describe it (e.g. <i>2 eggs and toast</i>). /cancel to stop.");
    }
    return replyTo(message, "Send your meal photo with the caption <code>/food</code>, or <code>/food 2 eggs and toast</code>.");
  }

  // ------------------------------------------------------------ corrections

  async function correctDraft(message, session, text) {
    const draft = await rpc("nb_get_draft", { p_draft_id: session.data.draft_id, p_telegram_user_id: message.from.id });
    const actor = await actorFor(message.from, message.chat);
    let items = null;
    let confidence = null;
    let notes = draft.notes;
    const blocked = await aiBlocked(actor);
    if (!blocked) {
      const answer = await ai.revise({ items: draft.items, text, context: aiContext(actor) });
      if (answer.ok && answer.result.intent === "food") {
        items = answer.result.items;
        confidence = answer.result.overall_confidence;
        notes = answer.result.notes;
      }
    }
    if (!items) {
      const parsed = parseManualFood(text);
      if (!parsed.complete) {
        return replyTo(message, blocked
          ? `${blockedText(blocked)}\nTo correct it by hand, type each item with calories: <code>chicken rice 450, tea 60</code>`
          : "I couldn't apply that. Try again, or type each item with calories: <code>chicken rice 450, tea 60</code>");
      }
      items = sanitizeItems(parsed.items);
      confidence = "high";
      notes = "Numbers typed by you.";
    }
    const updated = await rpc("nb_update_draft", {
      p_draft_id: draft.id, p_telegram_user_id: message.from.id, p_items: items, p_confidence: confidence, p_notes: notes,
    });
    await rpc("nb_session_set", { p_telegram_user_id: message.from.id, p_step: null, p_data: null });
    if (draft.reply_message_id) {
      await edit(draft.chat_id, draft.reply_message_id, "✏️ Updated: see the new estimate below.").catch(() => {});
    }
    return showDraft(message.chat.id, updated, actor.display_name);
  }

  async function fixEntry(message, session, text) {
    const actor = await actorFor(message.from, message.chat);
    const entries = await rpc("nb_entries", {
      p_telegram_user_id: message.from.id, p_chat_id: message.chat.id, p_chat_type: message.chat.type,
    });
    const entry = (entries || []).find((e) => e.id === session.data.entry_id);
    await rpc("nb_session_set", { p_telegram_user_id: message.from.id, p_step: null, p_data: null });
    if (!entry) return replyTo(message, "I can't find that meal any more. Try /edit again.");
    const blocked = await aiBlocked(actor);
    let result = null;
    if (!blocked) {
      const answer = await ai.revise({ items: entry.items.map(stripItem), text, context: aiContext(actor) });
      if (answer.ok && answer.result.intent === "food") result = answer.result;
    }
    if (!result) {
      const parsed = parseManualFood(text);
      if (!parsed.complete) {
        return replyTo(message, `${blocked ? blockedText(blocked) : "I couldn't apply that."}\n` +
          "To fix it by hand, send /edit again and type each item with calories: <code>chicken rice 450, tea 60</code>");
      }
      result = { items: sanitizeItems(parsed.items), overall_confidence: "high", notes: "Numbers typed by you.", meal: null };
    }
    return createTextDraft(message, actor, result, text, `fix:${message.chat.id}:${message.message_id}`, entry.meal, entry.id);
  }

  function stripItem(item) {
    const { id, position, ...rest } = item; // eslint-disable-line no-unused-vars
    return rest;
  }

  // ------------------------------------------------------------ reading

  const dayFor = (message) => rpc("nb_day", {
    p_telegram_user_id: message.from.id, p_chat_id: message.chat.id, p_chat_type: message.chat.type,
  });

  async function showToday(message) {
    return replyTo(message, todayText(await dayFor(message)));
  }

  async function showCalories(message) {
    const result = await dayFor(message);
    return replyTo(message, `🔥 ${calorieLine(result.day)}`);
  }

  async function showProtein(message) {
    const result = await dayFor(message);
    const c = result.day?.consumed;
    const unknown = c?.protein_unknown ? ` (${c.protein_unknown} item${c.protein_unknown === 1 ? "" : "s"} without a protein estimate)` : "";
    return replyTo(message, `💪 ${nutrientLine("Protein", c?.protein_g, result.day?.target?.protein_g, "g")}${unknown}`);
  }

  async function showHistory(message) {
    const result = await rpc("nb_history", {
      p_telegram_user_id: message.from.id, p_chat_id: message.chat.id, p_chat_type: message.chat.type, p_days: 7,
    });
    return replyTo(message, historyText(result));
  }

  async function showTargets(message) {
    return replyTo(message, targetsText(await dayFor(message), appUrl));
  }

  async function listEntries(message) {
    const entries = await rpc("nb_entries", {
      p_telegram_user_id: message.from.id, p_chat_id: message.chat.id, p_chat_type: message.chat.type,
    });
    if (!entries?.length) return replyTo(message, "No meals logged today or yesterday.");
    const lines = entries.map((e, i) => `${i + 1}. ${e.log_date} ${e.meal}: <b>${fmt(e.calories)} kcal</b>, ` +
      escapeHtml(e.items.map((it) => it.name).join(", ").slice(0, 70)));
    const keyboard = entries.map((e, i) => [
      { text: `✏️ Fix ${i + 1}`, callback_data: `fe:fx:${e.id}` },
      { text: `🗑 Remove ${i + 1}`, callback_data: `fe:rm:${e.id}` },
    ]);
    return replyTo(message, `🧾 <b>Your recent meals</b>\n${lines.join("\n")}`, { reply_markup: { inline_keyboard: keyboard } });
  }

  // Free text that is not a command: a question, or a food description.
  async function naturalLanguage(message, text) {
    if (!isQuestion(text)) return textFood(message, text);
    const lower = text.toLowerCase();
    if (/(calorie|kcal|cal\b)/.test(lower) && /(left|remain|have|budget|more|eat)/.test(lower)) return showCalories(message);
    if (/protein/.test(lower) && /(left|remain|how much|so far|need|to go|today)/.test(lower)) return showProtein(message);
    const actor = await actorFor(message.from, message.chat);
    const blocked = await aiBlocked(actor);
    if (blocked) {
      return replyTo(message, blocked === "not_configured"
        ? "I can't answer free questions yet. Try /today, /calories, /protein or /history."
        : blockedText(blocked));
    }
    const day = (await dayFor(message)).day;
    const today = {
      consumed: day.consumed, target: day.target, burned_kcal: day.burned_kcal,
      counts_exercise: day.count_exercise, remaining_kcal: day.remaining_kcal, water_ml: day.water_ml,
      meals: (day.entries || []).map((e) => ({ meal: e.meal, calories: e.calories, items: e.items.map((i) => i.name) })),
    };
    const answer = await ai.ask({ text, context: aiContext(actor, today) });
    if (!answer.ok) return replyTo(message, `${AI_FALLBACK[answer.reason] || AI_FALLBACK.unavailable} Try /today, /calories or /protein.`);
    if (answer.result.intent === "food") {
      return createTextDraft(message, actor, answer.result, text, `text:${message.chat.id}:${message.message_id}`);
    }
    if (answer.result.intent === "question" && answer.result.answer) {
      return replyTo(message, `${escapeHtml(answer.result.answer)}\n\n<i>General guidance, not medical advice.</i>`);
    }
    return replyTo(message, "I'm not sure what you mean. Try /help.");
  }

  // ------------------------------------------------------------ routing

  function addressedToMe(message) {
    const replyFrom = message.reply_to_message?.from;
    if (replyFrom?.is_bot && (!botUsername || replyFrom.username?.toLowerCase() === botUsername.toLowerCase())) return true;
    const text = message.text || message.caption || "";
    return Boolean(mention && text.match(mention));
  }

  async function handleMessage(message) {
    if (message.migrate_to_chat_id) {
      return rpc("nb_group_migrated", { p_old_chat_id: message.chat.id, p_new_chat_id: message.migrate_to_chat_id });
    }
    if (!message.from || message.from.is_bot) return;
    const isPrivate = message.chat.type === "private";
    const rawText = message.text ?? message.caption ?? "";
    const command = parseCommand(rawText, botUsername);

    if (command) {
      switch (command.name) {
        case "start":
          if (command.args && isPrivate) return linkAccount(message, command.args);
          return send(message.chat.id, help());
        case "link":
          if (!command.args) return replyTo(message, "Usage: <code>/link CODE</code> (make a code on the website: Health → Food → Food bot).");
          return linkAccount(message, command.args);
        case "linkgroup":
          return linkGroup(message, command.args);
        case "food":
        case "log":
          return startFood(message, command.args);
        case "today":
          return showToday(message);
        case "calories":
          return showCalories(message);
        case "protein":
          return showProtein(message);
        case "history":
          return showHistory(message);
        case "targets":
          return showTargets(message);
        case "edit":
          return listEntries(message);
        case "cancel":
          await rpc("nb_session_set", { p_telegram_user_id: message.from.id, p_step: null, p_data: null });
          return replyTo(message, "Cancelled.");
        case "help":
          return send(message.chat.id, help());
        default:
          if (isPrivate) return replyTo(message, "I don't know that command. Try /help.");
          return;
      }
    }

    if (!isPrivate && !addressedToMe(message)) return; // ordinary group chatter
    const text = mention ? rawText.replace(mention, "").trim() : rawText.trim();
    const session = await rpc("nb_session_get", { p_telegram_user_id: message.from.id });
    const sessionHere = session && session.data?.chat_id === message.chat.id ? session : null;

    if (largestPhoto(message)) {
      if (sessionHere) await rpc("nb_session_set", { p_telegram_user_id: message.from.id, p_step: null, p_data: null });
      return photoFood(message, text);
    }
    if (!text) return;
    if (sessionHere?.step === "correct") return correctDraft(message, sessionHere, text);
    if (sessionHere?.step === "fix_entry") return fixEntry(message, sessionHere, text);
    if (sessionHere?.step === "await_food") {
      await rpc("nb_session_set", { p_telegram_user_id: message.from.id, p_step: null, p_data: null });
      return textFood(message, text);
    }
    return naturalLanguage(message, text);
  }

  // Returns the text for answerCallbackQuery (shown as a small toast).
  async function handleCallback(callback) {
    const chat = callback.message?.chat;
    const from = callback.from;
    const data = callback.data || "";
    if (!chat) return null;

    const draftMatch = data.match(/^fd:(ok|no|ed|bk|h|d|t|r\d{1,2}):(.+)$/);
    if (draftMatch && UUID.test(draftMatch[2])) {
      const [, action, id] = draftMatch;
      const draft = await rpc("nb_get_draft", { p_draft_id: id, p_telegram_user_id: from.id });
      const messageId = callback.message.message_id;
      if (draft.status !== "pending" && action !== "ok") {
        await edit(chat.id, messageId, draft.status === "confirmed" ? "✅ Already saved." : "🗑 Discarded. Nothing was saved.");
        return null;
      }
      if (action === "ok") {
        const result = await rpc("nb_confirm_draft", { p_draft_id: id, p_telegram_user_id: from.id });
        const entry = result.entry;
        await edit(chat.id, messageId,
          `✅ <b>Saved</b> ${entry.meal}: ${escapeHtml(entry.items.map((i) => i.name).join(", "))}, <b>${fmt(entry.calories)} kcal</b>` +
          (entry.protein_g !== null && entry.protein_g !== undefined ? ` · protein ${fmt(entry.protein_g, 1)} g` : "") +
          (result.day ? `\n${calorieLine(result.day)}` : ""));
        return result.duplicate ? "Already saved" : "Saved";
      }
      if (action === "no") {
        await rpc("nb_discard_draft", { p_draft_id: id, p_telegram_user_id: from.id });
        await rpc("nb_session_set", { p_telegram_user_id: from.id, p_step: null, p_data: null });
        await edit(chat.id, messageId, "🗑 Discarded. Nothing was saved.");
        return "Discarded";
      }
      if (action === "ed") {
        await edit(chat.id, messageId, draftCard(draft, null), editKeyboard(draft));
        return null;
      }
      if (action === "bk") {
        await edit(chat.id, messageId, draftCard(draft, null), mainKeyboard(id));
        return null;
      }
      if (action === "t") {
        await rpc("nb_session_set", { p_telegram_user_id: from.id, p_step: "correct", p_data: { draft_id: id, chat_id: chat.id } });
        const who = chat.type === "private" ? "" : `<a href="tg://user?id=${from.id}">${escapeHtml(from.first_name || "you")}</a>, `;
        await send(chat.id, `✍️ ${who}reply with what to change, e.g. <i>it was brown rice, about half</i> or <i>no sauce</i>.`, {
          reply_markup: { force_reply: true, selective: true, input_field_placeholder: "e.g. half the rice, no sauce" },
        });
        return null;
      }
      let items = draft.items;
      if (action === "h") items = scaleItems(items, 0.5);
      if (action === "d") items = scaleItems(items, 1.5);
      if (action.startsWith("r")) {
        const index = Number(action.slice(1));
        if (items.length <= 1) return "Use Discard to remove everything";
        items = items.filter((_, i) => i !== index);
      }
      const updated = await rpc("nb_update_draft", {
        p_draft_id: id, p_telegram_user_id: from.id, p_items: items, p_confidence: null, p_notes: draft.notes,
      });
      await edit(chat.id, messageId, draftCard(updated, null), editKeyboard(updated));
      return "Updated";
    }

    const entryMatch = data.match(/^fe:(fx|rm|ry|keep):(.+)$/);
    if (entryMatch && UUID.test(entryMatch[2])) {
      const [, action, id] = entryMatch;
      const entries = await rpc("nb_entries", { p_telegram_user_id: from.id, p_chat_id: chat.id, p_chat_type: chat.type });
      const entry = (entries || []).find((e) => e.id === id);
      if (!entry) return "That's not one of your recent meals";
      const label = `${entry.meal}, ${fmt(entry.calories)} kcal (${entry.items.map((i) => i.name).join(", ").slice(0, 50)})`;
      if (action === "rm") {
        await send(chat.id, `Remove ${escapeHtml(label)}?`, {
          reply_markup: { inline_keyboard: [[
            { text: "🗑 Yes, remove", callback_data: `fe:ry:${id}` },
            { text: "Keep it", callback_data: `fe:keep:${id}` },
          ]] },
        });
        return null;
      }
      if (action === "ry") {
        const result = await rpc("nb_delete_entry", { p_telegram_user_id: from.id, p_entry_id: id });
        await edit(chat.id, callback.message.message_id, result.removed ? `🗑 Removed ${escapeHtml(label)}.` : "Already removed.");
        return "Removed";
      }
      if (action === "keep") {
        await edit(chat.id, callback.message.message_id, "Kept.");
        return null;
      }
      await rpc("nb_session_set", { p_telegram_user_id: from.id, p_step: "fix_entry", p_data: { entry_id: id, chat_id: chat.id } });
      const who = chat.type === "private" ? "" : `<a href="tg://user?id=${from.id}">${escapeHtml(from.first_name || "you")}</a>, `;
      await send(chat.id, `✍️ ${who}what should change in ${escapeHtml(label)}? e.g. <i>it was a small portion</i>, or type the items with calories.`, {
        reply_markup: { force_reply: true, selective: true, input_field_placeholder: "e.g. small portion, no rice" },
      });
      return null;
    }
    return null;
  }

  async function route(update) {
    if (update.message) return handleMessage(update.message);
    if (update.callback_query) {
      const callback = update.callback_query;
      let toast = null;
      let alert = false;
      try {
        toast = await handleCallback(callback);
      } catch (error) {
        if (!isUserError(error)) throw error;
        toast = userMessage(error);
        alert = true;
      }
      await telegram.call("answerCallbackQuery", {
        callback_query_id: callback.id, ...(toast ? { text: toast.slice(0, 190), show_alert: alert } : {}),
      }).catch(() => {});
    }
    // edited_message is ignored on purpose: an edit must not log twice.
  }

  // Friendly replies for expected problems; unexpected errors propagate so
  // the webhook returns 500 and Telegram retries (saving is idempotent).
  async function handleUpdate(update) {
    if (!Number.isSafeInteger(update?.update_id)) return { status: "ignored" };
    const claimed = await rpc("nb_claim_update", { p_update_id: update.update_id });
    if (!claimed) return { status: "duplicate" };
    try {
      try {
        await route(update);
      } catch (error) {
        if (!isUserError(error) || !update.message) throw error;
        await replyTo(update.message, `⚠️ ${escapeHtml(userMessage(error))}`);
      }
      await rpc("nb_finish_update", { p_update_id: update.update_id, p_ok: true });
      return { status: "ok" };
    } catch (error) {
      await rpc("nb_finish_update", { p_update_id: update.update_id, p_ok: false }).catch(() => {});
      throw error;
    }
  }

  return { handleUpdate };
}
