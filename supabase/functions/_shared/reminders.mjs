// Daily reminder run: claims due reminders in the database (exactly once per
// person per workout day) and sends them. Failed sends are marked and retried
// on a later run (up to 3 attempts within the reminder window).
import { formatReminder } from "./exercise-format.mjs";
import { constantTimeEqual } from "./telegram-bot.mjs";

export async function runReminders({ rpc, telegram, now = new Date(), log = console }) {
  const due = (await rpc("claim_due_reminders", { p_now: now.toISOString(), p_limit: 200 })) || [];
  let sent = 0;
  let failed = 0;

  for (const reminder of due) {
    try {
      await telegram.call("sendMessage", {
        chat_id: reminder.chat_id,
        text: formatReminder(reminder),
        parse_mode: "HTML",
        ...(reminder.destination === "dm"
          ? { reply_markup: { inline_keyboard: [[
              { text: "🎥 Check in", callback_data: "menu:checkin" },
              { text: "📊 Today", callback_data: "menu:today" },
            ]] } }
          : {}),
      });
      await rpc("finish_reminder", { p_user_id: reminder.user_id, p_workout_date: reminder.workout_date, p_ok: true });
      sent++;
    } catch (error) {
      failed++;
      log.error("reminder failed", reminder.user_id, error?.message);
      await rpc("finish_reminder", {
        p_user_id: reminder.user_id, p_workout_date: reminder.workout_date, p_ok: false,
        p_error: String(error?.message || error),
      }).catch(() => {});
    }
  }
  return { due: due.length, sent, failed };
}

export function createReminderHandler({ rpc, telegram, secret, log = console }) {
  return async function handle(request) {
    const header = request.headers.get("authorization") || "";
    if (!secret || !constantTimeEqual(header, `Bearer ${secret}`)) {
      return new Response("unauthorized", { status: 401 });
    }
    const result = await runReminders({ rpc, telegram, log });
    return Response.json(result);
  };
}
