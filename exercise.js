/* ---------------------------------------------------------------------------
   Exercise Challenge page. All rules (carry-over, ownership, idempotency)
   live in the database; this page only calls the RPCs and renders results.
   Telegram check-ins and website check-ins are the same records.
--------------------------------------------------------------------------- */

let exerciseOverview = null;

function exEl(id) {
  return document.getElementById(id);
}

function exerciseStatus(message, isError = false) {
  const element = exEl("exerciseStatus");
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

function exerciseDayLabel(isoDate) {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-SG", {
    weekday: "long", day: "numeric", month: "short"
  });
}

function myExerciseMember() {
  return exerciseOverview?.members.find(member => member.is_me) || null;
}

async function loadExercise() {
  if (!window.baobao?.coupleId) return;

  const { data, error } = await db.rpc("get_exercise_overview");
  if (error) {
    exerciseStatus(error.message, true);
    return;
  }

  exerciseOverview = data;
  exEl("exerciseDayLine").textContent =
    `${exerciseDayLabel(data.today)} · day boundaries follow ${data.timezone}`;
  exEl("reminderTimezone").textContent = data.timezone;

  renderExerciseBoards();
  renderMyExercises();
  renderReminderForm();
  renderTelegramState();
  renderExerciseHomeTile();
}

/* ------------------------------ boards ------------------------------ */

function renderExerciseBoards() {
  const container = exEl("exerciseBoards");
  container.innerHTML = "";

  exerciseOverview.members.forEach(member => {
    const card = document.createElement("section");
    card.className = "home-card exercise-board";

    const totalDue = member.balances.reduce((sum, b) => sum + b.daily_target + b.carryover, 0);
    const totalDone = member.balances.reduce((sum, b) => sum + Math.min(b.logged, b.daily_target + b.carryover), 0);
    const percent = totalDue ? Math.round((totalDone / totalDue) * 100) : 0;

    card.innerHTML = `
      <div class="exercise-board-head">
        <h2>${escapeHtml(`${member.avatar_emoji || "🐻"} ${member.display_name || "Partner"}`)}${member.is_me ? " (you)" : ""}</h2>
        <span class="visibility-badge ${member.telegram_linked ? "shared" : ""}">
          ${member.telegram_linked ? "Telegram linked" : "Telegram not linked"}
        </span>
      </div>
      <p class="home-muted">${member.balances.length ? `${percent}% of today's goal done` : "No exercises yet."}</p>
      <div class="exercise-rows"></div>
      <h3 class="exercise-subhead">Recent check-ins</h3>
      <ul class="exercise-log-list"></ul>
    `;

    const rows = card.querySelector(".exercise-rows");
    member.balances.forEach(balance => rows.appendChild(renderBalanceRow(balance)));

    const list = card.querySelector(".exercise-log-list");
    const logs = member.recent_logs.slice(0, 10);
    if (!logs.length) {
      list.innerHTML = `<li class="home-muted">No check-ins in the last two weeks.</li>`;
    }
    logs.forEach(log => list.appendChild(renderLogItem(log, member.is_me)));

    container.appendChild(card);
  });
}

function renderBalanceRow(balance) {
  const due = balance.daily_target + balance.carryover;
  const done = Math.min(balance.logged, due);
  const percent = due ? Math.round((done / due) * 100) : 100;
  const row = document.createElement("div");
  row.className = "exercise-row";
  row.innerHTML = `
    <div class="exercise-row-head">
      <strong>${escapeHtml(balance.name)}</strong>
      <span class="${balance.remaining ? "exercise-left" : "exercise-done"}">
        ${balance.remaining ? `${balance.remaining} to go` : "✅ done"}
      </span>
    </div>
    <div class="exercise-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${due}" aria-valuenow="${done}"
         aria-label="${escapeHtmlAttribute(balance.name)} progress">
      <span style="width:${percent}%"></span>
    </div>
    <p class="exercise-row-detail">
      ${balance.daily_target} today${balance.carryover ? ` + <b>${balance.carryover} carried over</b>` : ""}
      = ${due} due · ${balance.logged} done
    </p>
  `;
  return row;
}

function renderLogItem(log, isMine) {
  const item = document.createElement("li");
  item.className = "exercise-log" + (log.voided ? " voided" : "");
  const when = new Date(log.occurred_at).toLocaleString("en-SG", {
    weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit"
  });
  const source = { telegram_group: "group", telegram_dm: "DM", web: "website" }[log.source] || log.source;
  item.innerHTML = `
    <span>
      <b>${log.reps} ${escapeHtml(log.exercise_name)}</b>
      ${log.has_video ? `<span title="Time-lapse kept in Telegram">🎥</span>` : ""}
      <span class="home-muted">· ${escapeHtml(when)} · ${escapeHtml(source)}${log.voided ? " · corrected" : ""}${log.replaces_log_id ? " · fixed" : ""}</span>
    </span>
  `;

  if (isMine && !log.voided) {
    const actions = document.createElement("span");
    actions.className = "exercise-log-actions";
    const fix = document.createElement("button");
    fix.type = "button";
    fix.textContent = "Fix";
    fix.setAttribute("aria-label", `Fix ${log.reps} ${log.exercise_name}`);
    fix.onclick = () => correctExerciseLog(log);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${log.reps} ${log.exercise_name}`);
    remove.onclick = () => removeExerciseLog(log);
    actions.append(fix, remove);
    item.appendChild(actions);
  }
  return item;
}

function renderExerciseHomeTile() {
  const me = myExerciseMember();
  const element = exEl("homeExerciseRemaining");
  if (!element || !me) return;
  const remaining = me.balances.reduce((sum, b) => sum + b.remaining, 0);
  element.textContent = me.balances.length ? String(remaining) : "—";
  exEl("homeExerciseLabel").textContent = me.balances.length
    ? (remaining ? "reps left today" : "all done today ✅")
    : "set up your exercises";
}

/* --------------------------- my exercises --------------------------- */

function renderMyExercises() {
  const me = myExerciseMember();
  const list = exEl("myExerciseList");
  const select = exEl("webLogExercise");
  list.innerHTML = "";
  select.innerHTML = "";

  (me?.balances || []).forEach(balance => {
    const row = document.createElement("div");
    row.className = "my-exercise";
    row.innerHTML = `
      <label for="target-${balance.exercise_id}">${escapeHtml(balance.name)}</label>
      <input id="target-${balance.exercise_id}" type="number" min="1" max="10000" inputmode="numeric" value="${balance.daily_target}">
    `;
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = "Save";
    save.onclick = () => saveExerciseTarget(balance);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "Remove";
    remove.onclick = () => archiveExercise(balance);
    row.append(save, remove);
    list.appendChild(row);

    const option = document.createElement("option");
    option.value = balance.exercise_id;
    option.textContent = `${balance.name} (${balance.remaining} to go)`;
    select.appendChild(option);
  });

  if (!me?.balances.length) {
    list.innerHTML = `<p class="home-muted">No exercises yet. Add your first one below.</p>`;
  }
  exEl("webLogForm").hidden = !me?.balances.length;
}

function toggleCustomExercise() {
  const custom = exEl("addExercisePreset").value === "__custom";
  exEl("addExerciseCustom").hidden = !custom;
  exEl("addExerciseCustom").required = custom;
}

async function exerciseRpc(name, args, successMessage) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    exerciseStatus(error.hint || error.message, true);
    return null;
  }
  if (successMessage) exerciseStatus(successMessage);
  await loadExercise();
  return data ?? true;
}

async function submitAddExercise(event) {
  event.preventDefault();
  const preset = exEl("addExercisePreset").value;
  const name = preset === "__custom" ? exEl("addExerciseCustom").value.trim() : preset;
  const target = Number(exEl("addExerciseTarget").value);
  if (await exerciseRpc("add_my_exercise", { p_name: name, p_daily_target: target }, `${name} added: ${target} a day, starting today.`)) {
    exEl("addExerciseCustom").value = "";
  }
  return false;
}

async function saveExerciseTarget(balance) {
  const target = Number(exEl(`target-${balance.exercise_id}`).value);
  const result = await exerciseRpc("set_my_exercise_target", { p_exercise_id: balance.exercise_id, p_daily_target: target });
  if (result) {
    const startsToday = result.effective_from === exerciseOverview.today;
    exerciseStatus(`${balance.name}: ${target} a day from ${startsToday ? "today" : "tomorrow"}.`);
  }
}

async function archiveExercise(balance) {
  if (!confirm(`Remove ${balance.name}? It stops from tomorrow and its carry-over is cleared. History is kept.`)) return;
  await exerciseRpc("archive_my_exercise", { p_exercise_id: balance.exercise_id }, `${balance.name} removed from tomorrow.`);
}

/* ------------------------------ logging ------------------------------ */

async function submitWebLog(event) {
  event.preventDefault();
  const form = exEl("webLogForm");
  // One key per submit: a retried or double-clicked submit counts once.
  if (!form.dataset.key) form.dataset.key = crypto.randomUUID();
  const reps = Number(exEl("webLogReps").value);
  const result = await exerciseRpc("log_my_exercise", {
    p_exercise_id: exEl("webLogExercise").value,
    p_reps: reps,
    p_client_key: form.dataset.key
  });
  if (result) {
    delete form.dataset.key;
    exEl("webLogReps").value = "";
    exerciseStatus(result.duplicate ? "Already logged." : `Logged ${result.reps} ${result.exercise_name}.`);
  }
  return false;
}

async function correctExerciseLog(log) {
  const answer = prompt(`Correct ${log.exercise_name} on ${log.workout_date}. How many reps should it be? (0 removes it)`, String(log.reps));
  if (answer === null) return;
  const reps = Number(answer);
  if (!Number.isInteger(reps) || reps < 0) {
    exerciseStatus("Please enter a whole number.", true);
    return;
  }
  await exerciseRpc("correct_my_exercise_log", { p_log_id: log.id, p_new_reps: reps },
    "Corrected. Balances from that day on were recalculated.");
}

async function removeExerciseLog(log) {
  if (!confirm(`Remove ${log.reps} ${log.exercise_name} from ${log.workout_date}?`)) return;
  await exerciseRpc("correct_my_exercise_log", { p_log_id: log.id, p_new_reps: 0 },
    "Removed. Balances from that day on were recalculated.");
}

/* ------------------------------ reminder ------------------------------ */

function renderReminderForm() {
  const reminder = myExerciseMember()?.reminder;
  exEl("reminderEnabled").checked = reminder ? reminder.enabled : true;
  exEl("reminderTime").value = (reminder?.remind_at || "08:00").slice(0, 5);
  exEl("reminderDestination").value = reminder?.destination || "dm";
}

async function submitReminder(event) {
  event.preventDefault();
  const destination = exEl("reminderDestination").value;
  const saved = await exerciseRpc("set_my_reminder", {
    p_enabled: exEl("reminderEnabled").checked,
    p_remind_at: exEl("reminderTime").value,
    p_destination: destination
  }, "Reminder saved.");
  if (saved && destination === "group" && !exerciseOverview.group) {
    exerciseStatus("Reminder saved. Until a group is linked, it goes to your DM.");
  }
  return false;
}

/* ------------------------------ telegram ------------------------------ */

function renderTelegramState() {
  const me = myExerciseMember();
  const group = exerciseOverview.group;
  exEl("telegramAccountState").textContent = me?.telegram_linked
    ? `Linked${me.telegram_username ? ` as @${me.telegram_username}` : ""}.`
    : "Link your Telegram so the bot knows your check-ins are yours.";
  exEl("telegramLinkButton").textContent = me?.telegram_linked ? "🔗 Re-link Telegram" : "🔗 Link my Telegram";
  exEl("telegramUnlinkButton").hidden = !me?.telegram_linked;
  exEl("telegramGroupState").textContent = group
    ? `Group linked: ${group.title || "your group"}.`
    : "No group linked yet. Add the bot to your private group, then link it here.";
  exEl("telegramGroupUnlinkButton").hidden = !group;
}

async function createTelegramCode(purpose) {
  const { data, error } = await db.rpc("create_telegram_link_code", { p_purpose: purpose });
  if (error) {
    exerciseStatus(error.message, true);
    return;
  }
  const bot = typeof TELEGRAM_BOT_USERNAME === "string" ? TELEGRAM_BOT_USERNAME : "";
  const box = exEl("telegramCodeBox");
  const link = exEl("telegramDeepLink");
  box.hidden = false;
  exEl("telegramCode").textContent = purpose === "account" ? `/link ${data.code}` : `/linkgroup ${data.code}`;
  exEl("telegramCodeHelp").textContent = purpose === "account"
    ? `Send this to ${bot ? "@" + bot : "the bot"} in a private chat:`
    : "Add the bot to your private group, then post this in the group yourself:";
  if (bot) {
    link.hidden = false;
    link.href = purpose === "account"
      ? `https://t.me/${bot}?start=${data.code}`
      : `https://t.me/${bot}?startgroup=link`;
    link.textContent = purpose === "account" ? "Open Telegram and link" : "Add the bot to a group";
  } else {
    link.hidden = true;
  }
  exEl("telegramCodeExpiry").textContent =
    `Works once, until ${new Date(data.expires_at).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}.`;
}

async function unlinkTelegram() {
  if (!confirm("Unlink your Telegram? The bot will stop accepting your check-ins until you link again.")) return;
  exEl("telegramCodeBox").hidden = true;
  await exerciseRpc("unlink_my_telegram", {}, "Telegram unlinked.");
}

async function unlinkTelegramGroup() {
  if (!confirm("Unlink the group? Check-ins posted there will no longer count.")) return;
  exEl("telegramCodeBox").hidden = true;
  await exerciseRpc("unlink_couple_telegram_group", {}, "Group unlinked.");
}
