// Telegram bot logic for the exercise challenge. Pure and dependency-injected
// so it runs in a Supabase Edge Function (Deno) and in Node tests.
//
//   rpc(name, args)          -> calls a service-role Postgres function; throws
//                               errors with { code, message, hint }
//   telegram.call(method, p) -> Telegram Bot API
//
// Who may log what is decided by the database (_tg_actor): the sender must be
// a linked account, in their own DM with the bot or in the group linked to
// their couple, and can only log against their own exercises.

import { HELP_TEXT, escapeHtml, formatBalanceLines, formatPerson } from "./exercise-format.mjs";

const USER_ERROR_CODES = new Set(["P0001", "42501", "22023", "23505"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUserError(error) {
  return USER_ERROR_CODES.has(error?.code);
}

export function userMessage(error) {
  return error?.hint || error?.message || "Something went wrong.";
}

// "/log@MyBot situps 15" -> { name: "log", args: "situps 15" }. Commands
// addressed to a different bot are ignored.
export function parseCommand(text, botUsername) {
  const match = String(text || "").trim().match(/^\/([a-z_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  if (match[2] && botUsername && match[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return { name: match[1].toLowerCase(), args: (match[3] || "").trim() };
}

// "situps 15", "15 situps", "jumping jacks 30" -> { exercise, reps }
export function parseLogArgs(args) {
  const tokens = String(args || "").split(/\s+/).filter(Boolean);
  const index = tokens.findIndex((t) => /^\d+$/.test(t));
  if (index < 0) return null;
  const reps = Number(tokens[index]);
  const exercise = tokens.filter((_, i) => i !== index).join(" ");
  if (!exercise || !Number.isSafeInteger(reps)) return null;
  return { exercise, reps };
}

export function videoEvidence(message) {
  if (!message) return null;
  const document = message.document?.mime_type?.startsWith("video/") ? message.document : null;
  const media = message.video || message.video_note || message.animation || document;
  if (!media) return null;
  const kind = message.video ? "video" : message.video_note ? "video_note" : message.animation ? "animation" : "document";
  return {
    chat_id: message.chat.id,
    message_id: message.message_id,
    kind,
    file_id: media.file_id,
    file_unique_id: media.file_unique_id,
    duration: media.duration ?? null,
    date: message.date,
    from_id: message.from?.id ?? null,
  };
}

function messageTime(unixSeconds) {
  return new Date((unixSeconds || Date.now() / 1000) * 1000).toISOString();
}

export function createBot({ rpc, telegram, botUsername = "", appUrl = "", newId = () => crypto.randomUUID() }) {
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

  const menuKeyboard = {
    inline_keyboard: [[
      { text: "🎥 Check in", callback_data: "menu:checkin" },
      { text: "📊 Today", callback_data: "menu:today" },
    ]],
  };

  // ------------------------------------------------------------ commands

  async function linkAccount(message, code) {
    if (message.chat.type !== "private") {
      return replyTo(message, "Please send your personal link code to me in a private chat, not in a group.");
    }
    const result = await rpc("tg_link_account", {
      p_code: code,
      p_telegram_user_id: message.from.id,
      p_username: message.from.username ?? null,
      p_first_name: message.from.first_name ?? null,
    });
    return replyTo(
      message,
      `🔗 Linked! Hi ${escapeHtml(result.display_name || message.from.first_name)}. ` +
        "You can now log workouts here or in your linked group.\n\n" + HELP_TEXT,
      { reply_markup: menuKeyboard },
    );
  }

  async function linkGroup(message, code) {
    if (!["group", "supergroup"].includes(message.chat.type)) {
      return replyTo(message, "Post <code>/linkgroup CODE</code> inside your private couple group.");
    }
    if (!code) return replyTo(message, "Usage: <code>/linkgroup CODE</code> (make a group code on the website).");
    const result = await rpc("tg_link_group", {
      p_code: code,
      p_telegram_user_id: message.from.id,
      p_chat_id: message.chat.id,
      p_chat_title: message.chat.title ?? null,
    });
    return replyTo(
      message,
      `💞 This group is now linked to <b>${escapeHtml(result.couple_name)}</b>.\n` +
        "Post a time-lapse and reply to it with <code>/log situps 15</code>.",
    );
  }

  async function showToday(message, fromUser = message.from) {
    const result = await rpc("tg_balance", {
      p_telegram_user_id: fromUser.id,
      p_chat_id: message.chat.id,
      p_chat_type: message.chat.type,
    });
    const text = (result.people || []).map((p) => formatPerson(p.display_name, p.balances, result.today)).join("\n\n");
    return send(message.chat.id, text || "Nothing scheduled today.");
  }

  async function logFromCommand(message, args) {
    const parsed = parseLogArgs(args);
    if (!parsed) {
      return replyTo(message, "Usage: <code>/log situps 15</code> — reply to your video with it, or put it in the video caption.");
    }

    // Evidence: the video carrying the command as its caption, or the video
    // this command replies to. Only your own video counts as your evidence.
    let evidence = videoEvidence(message);
    let note = "";
    const target = message.reply_to_message;
    if (!evidence && target) {
      const replied = videoEvidence(target);
      if (replied && replied.from_id !== message.from.id) {
        return replyTo(message, "Please reply to <b>your own</b> video. Each person logs their own workout.");
      }
      evidence = replied;
      if (!replied) note = "\n<i>Tip: reply to your time-lapse video so it is saved as evidence.</i>";
    } else if (!evidence) {
      note = message.chat.type === "private"
        ? ""
        : "\n<i>Tip: reply to your time-lapse video so it is saved as evidence.</i>";
    }

    const result = await rpc("tg_log", {
      p_telegram_user_id: message.from.id,
      p_chat_id: message.chat.id,
      p_chat_type: message.chat.type,
      p_message_id: message.message_id,
      p_message_date: messageTime(message.date),
      p_exercise: parsed.exercise,
      p_reps: parsed.reps,
      p_evidence: evidence,
      p_idempotency_key: `tg:${message.chat.id}:${message.message_id}`,
    });
    return replyTo(message, logReply(result, evidence) + note);
  }

  function logReply(result, evidence) {
    const head = result.duplicate
      ? `✅ Already counted: ${result.reps} ${escapeHtml(result.exercise_name)}.`
      : `✅ Logged <b>${result.reps} ${escapeHtml(result.exercise_name)}</b> for ${escapeHtml(result.display_name)}` +
        ` (self-reported${evidence ? ", 🎥 video saved" : ""}).`;
    return `${head}\n\n${formatPerson(result.display_name, result.balances, result.workout_date)}`;
  }

  async function undo(message) {
    const result = await rpc("tg_undo_last", {
      p_telegram_user_id: message.from.id,
      p_chat_id: message.chat.id,
      p_chat_type: message.chat.type,
      p_message_id: message.message_id,
    });
    const head = result.duplicate
      ? "↩️ Already undone."
      : `↩️ Removed ${result.reps} ${escapeHtml(result.exercise_name)}. Balances recalculated.`;
    return replyTo(message, `${head}\n\n${formatPerson(result.display_name, result.balances, result.workout_date)}`);
  }

  // ------------------------------------------------- guided DM check-in

  async function startCheckin(chat, fromUser, evidence = null) {
    // Verifies the account before starting.
    const context = await rpc("tg_context", {
      p_telegram_user_id: fromUser.id, p_chat_id: chat.id, p_chat_type: chat.type,
    });
    const data = { checkin_id: newId(), evidence };
    if (!evidence) {
      await rpc("tg_session_set", { p_telegram_user_id: fromUser.id, p_step: "video", p_data: data });
      return send(chat.id, "🎥 Send your time-lapse video for this check-in (or tap <b>Skip</b>).", {
        reply_markup: { inline_keyboard: [[{ text: "Skip video", callback_data: "ci:skip" }, { text: "Cancel", callback_data: "ci:cancel" }]] },
      });
    }
    return askExercise(chat, fromUser, data, context);
  }

  async function askExercise(chat, fromUser, data, context) {
    context ??= await rpc("tg_context", { p_telegram_user_id: fromUser.id, p_chat_id: chat.id, p_chat_type: chat.type });
    const balances = context.balances || [];
    if (!balances.length) {
      await rpc("tg_session_set", { p_telegram_user_id: fromUser.id, p_step: null, p_data: null });
      return send(chat.id, "You have no exercises yet. Add them on the website first.");
    }
    await rpc("tg_session_set", { p_telegram_user_id: fromUser.id, p_step: "exercise", p_data: data });
    const rows = balances.map((b) => [{
      text: `${b.name} (${b.remaining} to go)`,
      callback_data: `ci:ex:${b.exercise_id}`,
    }]);
    rows.push([{ text: "Cancel", callback_data: "ci:cancel" }]);
    return send(chat.id, `${data.evidence ? "Got your video 🎥 " : ""}Which exercise?`, { reply_markup: { inline_keyboard: rows } });
  }

  async function askReps(chat, fromUser, data, exerciseId) {
    const context = await rpc("tg_context", { p_telegram_user_id: fromUser.id, p_chat_id: chat.id, p_chat_type: chat.type });
    const exercise = (context.balances || []).find((b) => b.exercise_id === exerciseId);
    if (!exercise) return send(chat.id, "That exercise is not on your list.");
    await rpc("tg_session_set", {
      p_telegram_user_id: fromUser.id, p_step: "reps",
      p_data: { ...data, exercise_id: exerciseId, exercise_name: exercise.name },
    });
    const options = [...new Set([exercise.remaining, 5, 10, 15, 20, 30].filter((n) => n > 0))].slice(0, 6);
    return send(chat.id, `How many <b>${escapeHtml(exercise.name)}</b>? Tap a number or type it.`, {
      reply_markup: {
        inline_keyboard: [
          options.map((n) => ({ text: String(n), callback_data: `ci:reps:${n}` })),
          [{ text: "Cancel", callback_data: "ci:cancel" }],
        ],
      },
    });
  }

  async function finishCheckin(chat, fromUser, data, reps) {
    const evidence = data.evidence || null;
    const result = await rpc("tg_log", {
      p_telegram_user_id: fromUser.id,
      p_chat_id: chat.id,
      p_chat_type: chat.type,
      p_message_id: evidence?.message_id ?? null,
      p_message_date: messageTime(evidence?.date),
      p_exercise: data.exercise_id,
      p_reps: reps,
      p_evidence: evidence,
      // One check-in = one log, even if a button is tapped twice.
      p_idempotency_key: `tgdm:${data.checkin_id}`,
    });
    await rpc("tg_session_set", { p_telegram_user_id: fromUser.id, p_step: null, p_data: null });
    return send(chat.id, logReply(result, evidence), { reply_markup: menuKeyboard });
  }

  async function handleDmMessage(message, session) {
    const evidence = videoEvidence(message);
    if (session?.step === "video" && evidence) {
      return askExercise(message.chat, message.from, { ...session.data, evidence });
    }
    if (!session && evidence) {
      return startCheckin(message.chat, message.from, evidence);
    }
    if (session?.step === "reps" && /^\s*\d+\s*$/.test(message.text || "")) {
      return finishCheckin(message.chat, message.from, session.data, Number(message.text.trim()));
    }
    if (session?.step === "reps") return replyTo(message, "Please type a whole number of reps, or tap a button above.");
    if (session?.step === "video") return replyTo(message, "Send a video, or tap <b>Skip video</b> above.");
    if (session?.step === "exercise") return replyTo(message, "Tap one of the exercises above.");
    return send(message.chat.id, HELP_TEXT, { reply_markup: menuKeyboard });
  }

  // ------------------------------------------------------------ routing

  async function handleMessage(message) {
    if (!message?.from || message.from.is_bot) return;

    if (message.migrate_to_chat_id) {
      return rpc("tg_group_migrated", { p_old_chat_id: message.chat.id, p_new_chat_id: message.migrate_to_chat_id });
    }

    const isPrivate = message.chat.type === "private";
    const command = parseCommand(message.text ?? message.caption, botUsername);

    if (!command) {
      if (!isPrivate) return; // the bot ignores ordinary group chatter
      const session = await rpc("tg_session_get", { p_telegram_user_id: message.from.id });
      return handleDmMessage(message, session);
    }

    switch (command.name) {
      case "start":
        if (command.args && isPrivate) return linkAccount(message, command.args);
        return send(message.chat.id, HELP_TEXT, isPrivate ? { reply_markup: menuKeyboard } : {});
      case "link":
        if (!command.args) return replyTo(message, "Usage: <code>/link CODE</code> (make a code on the website).");
        return linkAccount(message, command.args);
      case "linkgroup":
        return linkGroup(message, command.args);
      case "log":
        return logFromCommand(message, command.args);
      case "today":
      case "balance":
        return showToday(message);
      case "undo":
        return undo(message);
      case "checkin":
        if (!isPrivate) {
          return replyTo(message, "In the group: post your video, then reply to it with <code>/log situps 15</code>. For a guided check-in, DM me /checkin.");
        }
        return startCheckin(message.chat, message.from);
      case "cancel":
        await rpc("tg_session_set", { p_telegram_user_id: message.from.id, p_step: null, p_data: null });
        return replyTo(message, "Cancelled.");
      case "help":
        return send(message.chat.id, HELP_TEXT);
      default:
        if (isPrivate) return replyTo(message, "I don't know that command. Try /help.");
    }
  }

  async function handleCallback(callback) {
    await telegram.call("answerCallbackQuery", { callback_query_id: callback.id }).catch(() => {});
    const chat = callback.message?.chat;
    if (!chat || chat.type !== "private") return;
    const fromUser = callback.from;
    const data = callback.data || "";

    if (data === "menu:today") return showToday({ chat, from: fromUser }, fromUser);
    if (data === "menu:checkin") return startCheckin(chat, fromUser);

    const session = await rpc("tg_session_get", { p_telegram_user_id: fromUser.id });
    if (data === "ci:cancel") {
      await rpc("tg_session_set", { p_telegram_user_id: fromUser.id, p_step: null, p_data: null });
      return send(chat.id, "Check-in cancelled.");
    }
    if (!session) return send(chat.id, "That check-in has expired. Send /checkin to start again.");

    if (data === "ci:skip" && session.step === "video") return askExercise(chat, fromUser, session.data);
    if (data.startsWith("ci:ex:") && session.step === "exercise") {
      const exerciseId = data.slice(6);
      if (!UUID.test(exerciseId)) return;
      return askReps(chat, fromUser, session.data, exerciseId);
    }
    if (data.startsWith("ci:reps:") && session.step === "reps") {
      return finishCheckin(chat, fromUser, session.data, Number(data.slice(8)));
    }
  }

  async function route(update) {
    if (update.message) return handleMessage(update.message);
    if (update.callback_query) return handleCallback(update.callback_query);
    // edited_message is ignored on purpose: an edit must not log twice.
  }

  // Replies with a friendly message for expected problems (not linked, wrong
  // chat, bad code, unknown exercise…). Unexpected errors propagate so the
  // webhook returns 500 and Telegram retries; logging is idempotent.
  async function handleUpdate(update) {
    if (!Number.isSafeInteger(update?.update_id)) return { status: "ignored" };
    const claimed = await rpc("tg_claim_update", { p_update_id: update.update_id });
    if (!claimed) return { status: "duplicate" };

    try {
      try {
        await route(update);
      } catch (error) {
        if (!isUserError(error)) throw error;
        const message = update.message || update.callback_query?.message;
        if (message) {
          await send(message.chat.id, `⚠️ ${escapeHtml(userMessage(error))}`,
            update.message ? { reply_parameters: { message_id: update.message.message_id, allow_sending_without_reply: true } } : {});
        }
      }
      await rpc("tg_finish_update", { p_update_id: update.update_id, p_ok: true });
      return { status: "ok" };
    } catch (error) {
      await rpc("tg_finish_update", { p_update_id: update.update_id, p_ok: false }).catch(() => {});
      throw error;
    }
  }

  return { handleUpdate, formatBalanceLines };
}

// Wraps the bot as a fetch-style handler that checks Telegram's secret header.
export function createWebhookHandler({ bot, secret, log = console }) {
  return async function handle(request) {
    if (request.method !== "POST") return new Response("ok");
    const header = request.headers.get("x-telegram-bot-api-secret-token") || "";
    if (!secret || !constantTimeEqual(header, secret)) {
      return new Response("unauthorized", { status: 401 });
    }
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("bad request", { status: 400 });
    }
    try {
      const result = await bot.handleUpdate(update);
      return Response.json(result);
    } catch (error) {
      log.error("telegram update failed", update?.update_id, error?.message);
      return new Response("retry", { status: 500 });
    }
  };
}

export function constantTimeEqual(a, b) {
  const encoder = new TextEncoder();
  const x = encoder.encode(String(a));
  const y = encoder.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
