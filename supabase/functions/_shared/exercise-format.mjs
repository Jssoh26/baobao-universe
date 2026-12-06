// Text formatting shared by the bot replies and reminders (Telegram HTML).

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function formatDay(isoDate) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

// One line per exercise: what is due today (target + carryover), what is
// done, and what remains.
export function formatBalanceLines(balances) {
  if (!balances?.length) {
    return "No exercises yet. Add yours on the website (Exercise page).";
  }
  return balances.map((b) => {
    const due = b.daily_target + b.carryover;
    const carried = b.carryover ? ` + ${b.carryover} carried` : "";
    const name = escapeHtml(b.name);
    if (b.remaining === 0) {
      return `✅ <b>${name}</b>: done (${b.logged}/${due})`;
    }
    return `• <b>${name}</b>: <b>${b.remaining}</b> to go · ${due} due (${b.daily_target} today${carried}) · ${b.logged} done`;
  }).join("\n");
}

export function formatPerson(name, balances, day) {
  return `<b>${escapeHtml(name || "You")}</b> — ${formatDay(day)}\n${formatBalanceLines(balances)}`;
}

export function formatReminder(reminder) {
  const greeting = reminder.destination === "group"
    ? `⏰ <b>${escapeHtml(reminder.display_name)}</b>, here's today's exercise (${formatDay(reminder.workout_date)}):`
    : `⏰ Hi ${escapeHtml(reminder.display_name)}! Today's exercise (${formatDay(reminder.workout_date)}):`;
  const howTo = reminder.destination === "group"
    ? "Post your time-lapse here, then reply to it with e.g. <code>/log situps 15</code>."
    : "Tap <b>Check in</b> below, or post your video in your group and reply <code>/log situps 15</code>.";
  return `${greeting}\n${formatBalanceLines(reminder.balances)}\n\n${howTo}`;
}

export const HELP_TEXT = [
  "<b>Baobao exercise bot</b> 💪",
  "",
  "<b>Link</b>: on the website open Exercise → Link Telegram, then send me <code>/link CODE</code> (or tap the link there).",
  "<b>Link your group</b>: add me to your private group and post <code>/linkgroup CODE</code> with a group code from the website.",
  "",
  "<b>Log in the group</b>: post your time-lapse video, then reply to it with <code>/log situps 15</code>. You can also put the command in the video caption.",
  "<b>Log in DM</b>: <code>/checkin</code> walks you through it, or send <code>/log pushups 10</code>.",
  "<b>/today</b> shows today's balance. <b>/undo</b> removes your latest check-in from today.",
  "",
  "Reps are self-reported. Videos stay in Telegram; only a reference is saved.",
].join("\n");
