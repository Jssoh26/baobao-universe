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
  exerciseMonthlyLoaded = false;
  await loadExerciseStats();
}

/* ------------------------------ boards ------------------------------ */

// Which "Recent check-ins" lists are open, kept while boards re-render.
const exerciseRecentOpen = new Set();

function renderExerciseBoards() {
  const container = exEl("exerciseBoards");
  container.innerHTML = "";

  // You first: your own goals are what you came to see.
  const members = [...exerciseOverview.members].sort((a, b) => Number(b.is_me) - Number(a.is_me));
  members.forEach(member => {
    const card = document.createElement("section");
    card.className = "home-card exercise-board" + (member.is_me ? " mine" : "");
    if (member.is_me) card.dataset.me = "true";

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
      ${member.balances.length
        ? `<div class="exercise-today">
             <strong class="exercise-percent">${percent}%</strong>
             <span class="home-muted">of today's goal · ${totalDone} of ${totalDue} reps</span>
           </div>
           <div class="exercise-bar exercise-total-bar" aria-hidden="true"><span style="width:${percent}%"></span></div>`
        : `<p class="home-muted">${member.is_me ? "No exercises yet. Add one in ⚙️ Settings." : "No exercises yet."}</p>`}
      ${member.is_me ? `<p class="exercise-streak home-muted" hidden></p>` : ""}
      <div class="exercise-rows"></div>
      <details class="exercise-recent">
        <summary>Recent check-ins <span class="home-muted">(${member.recent_logs.length})</span></summary>
        <ul class="exercise-log-list"></ul>
      </details>
    `;
    const recent = card.querySelector(".exercise-recent");
    const key = member.user_id || member.display_name;
    recent.open = exerciseRecentOpen.has(key);
    recent.addEventListener("toggle", () => {
      if (recent.open) exerciseRecentOpen.add(key);
      else exerciseRecentOpen.delete(key);
    });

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
  renderExerciseStreak();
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
    if (!result.duplicate && typeof refreshFitnessQuietly === "function") refreshFitnessQuietly();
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

/* ------------------------------ stats ------------------------------ */

let exerciseStatsDays = 7;
let exerciseStats = null;

const pct = value => (value === null || value === undefined ? "—" : `${Math.round(Number(value) * 100)}%`);

function shortDay(isoDate, options = { weekday: "short", day: "numeric", month: "short" }) {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-SG", options);
}

async function loadExerciseStats(days = exerciseStatsDays) {
  if (!window.baobao?.coupleId) return;
  exerciseStatsDays = days;
  document.querySelectorAll("[data-stats-days]").forEach(button => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.statsDays) === days));
  });

  const { data, error } = await db.rpc("get_exercise_stats", { p_days: days });
  if (error) {
    exEl("statsPeople").innerHTML = `<p class="home-muted">${escapeHtml(error.message)}</p>`;
    return;
  }
  exerciseStats = data;
  renderExerciseStreak();
  exEl("statsRangeLine").textContent =
    `${shortDay(data.window_from)} – ${shortDay(data.window_to)} (finished days), plus today in progress`;
  renderStatsCompare();
  renderStatsPeople();
  if (typeof renderDailyRepsChart === "function") renderDailyRepsChart();
  if (typeof loadExerciseMonthly === "function" && !exerciseMonthlyLoaded) {
    exerciseMonthlyLoaded = true;
    loadExerciseMonthly();
  }
}

// The monthly trend doesn't change with 7/30 days: load it once per refresh.
let exerciseMonthlyLoaded = false;

// Charts measure their width, so draw them again when the Stats tab opens.
document.addEventListener("innertab", event => {
  if (event.detail?.name !== "exercise" || event.detail?.tab !== "stats") return;
  if (typeof renderDailyRepsChart === "function") renderDailyRepsChart();
  if (typeof renderMonthlyCharts === "function") renderMonthlyCharts();
});

// A one-line daily summary on the Today tab, from the same stats.
function renderExerciseStreak() {
  const line = document.querySelector(".exercise-board.mine .exercise-streak");
  const me = exerciseStats?.members?.find(m => m.is_me);
  if (!line || !me) return;
  const s = me.summary;
  const streak = s.current_streak > 0 ? `🔥 ${s.current_streak}-day streak` : "No streak yet: finish today to start one";
  const rate = s.on_time_rate === null ? "" : ` · on time ${pct(s.on_time_rate)} over the last ${exerciseStatsDays} days`;
  line.textContent = streak + rate;
  line.hidden = false;
}

// Consistency first (on-time rate), completion as the tie-breaker. Both are
// relative to each person's own goals, so different exercises compare fairly.
function statsLeader(members) {
  const ranked = members
    .filter(m => m.summary.scheduled_days > 0)
    .map(m => ({ m, rate: Number(m.summary.on_time_rate), completion: Number(m.summary.avg_completion) }))
    .sort((a, b) => b.rate - a.rate || b.completion - a.completion);
  if (ranked.length < 2) return { text: ranked.length ? "" : "Add exercises to start comparing.", leaderId: null };
  const [first, second] = ranked;
  if (first.rate === second.rate && first.completion === second.completion) {
    return { text: "Neck and neck: you're equally consistent. 🤝", leaderId: null };
  }
  const by = first.rate !== second.rate
    ? `on-time ${pct(first.rate)} vs ${pct(second.rate)}`
    : `same on-time rate; completion ${pct(first.completion)} vs ${pct(second.completion)}`;
  return { text: `${first.m.display_name} is ahead on consistency (${by}).`, leaderId: first.m.user_id };
}

function renderStatsCompare() {
  const members = exerciseStats.members;
  const leader = statsLeader(members);
  const container = exEl("statsCompare");
  container.innerHTML = `
    <h3 class="exercise-subhead">Fair play: each of you vs your own goals</h3>
    <div class="stats-compare-rows"></div>
    <p class="home-muted">${escapeHtml(leader.text)}</p>
  `;
  const rows = container.querySelector(".stats-compare-rows");
  members.forEach(member => {
    const rate = member.summary.on_time_rate;
    const row = document.createElement("div");
    row.className = "stats-compare-row";
    row.innerHTML = `
      <span class="stats-compare-name">${escapeHtml(member.display_name)}${member.user_id === leader.leaderId ? " 🏆" : ""}</span>
      <span class="stats-meter" role="img"
            aria-label="${escapeHtmlAttribute(`${member.display_name}: on time ${pct(rate)} of ${member.summary.scheduled_days} days with a goal`)}">
        <span style="width:${rate === null ? 0 : Math.round(rate * 100)}%"></span>
      </span>
      <span class="stats-compare-value">${pct(rate)}</span>
    `;
    rows.appendChild(row);
  });
}

function dayCellLevel(day) {
  if (!day.scheduled) return "none";
  const c = Number(day.completion || 0);
  if (c >= 1) return "full";
  if (c >= 0.5) return "high";
  if (c > 0) return "low";
  return "zero";
}

function dayDescription(day) {
  if (!day.scheduled) return `${shortDay(day.date)}: no goal set`;
  const status = day.in_progress ? (day.on_time ? "done on time" : "in progress") : (day.on_time ? "on time" : "not on time");
  const carry = day.carryover ? `, ${day.carryover} carried over` : "";
  return `${shortDay(day.date)}: ${pct(day.completion)} of the day's target${carry}, ${status}`;
}

function dayIcon(day) {
  if (!day.scheduled) return "–";
  if (day.on_time) return "✓";
  return day.in_progress ? "…" : "✗";
}

function renderStatsPeople() {
  const container = exEl("statsPeople");
  container.innerHTML = "";

  exerciseStats.members.forEach(member => {
    const s = member.summary;
    const card = document.createElement("article");
    card.className = "stats-person";
    card.innerHTML = `
      <h3>${escapeHtml(`${member.avatar_emoji || "🐻"} ${member.display_name}`)}${member.is_me ? " (you)" : ""}</h3>
      <div class="stats-tiles">
        <div class="stat-tile"><span class="stat-label">On-time rate</span><strong>${pct(s.on_time_rate)}</strong>
          <span class="stat-sub">${s.on_time_days} of ${s.scheduled_days} days with a goal</span></div>
        <div class="stat-tile"><span class="stat-label">Avg completion</span><strong>${pct(s.avg_completion)}</strong>
          <span class="stat-sub">of each day's target, max 100%</span></div>
        <div class="stat-tile"><span class="stat-label">Current streak</span><strong>${s.current_streak} 🔥</strong>
          <span class="stat-sub">on-time days in a row</span></div>
        <div class="stat-tile"><span class="stat-label">Longest streak</span><strong>${s.longest_streak}</strong>
          <span class="stat-sub">all time</span></div>
        <div class="stat-tile"><span class="stat-label">Reps</span><strong>${s.total_reps}</strong>
          <span class="stat-sub">this range, incl. today</span></div>
        <div class="stat-tile"><span class="stat-label">Carried into today</span><strong>${s.carryover_today ?? 0}</strong>
          <span class="stat-sub">owed from earlier days</span></div>
        <div class="stat-tile"><span class="stat-label">Calories burned</span><strong>${typeof kcalForList === "function" ? escapeHtml(fmtKcal(kcalForList(member.weekly, memberWeightKg(member.user_id)))) : "—"}</strong>
          <span class="stat-sub">rough estimate, this range</span></div>
      </div>
      <h4 class="stats-subhead">Daily goal completion</h4>
      <div class="day-strip ${exerciseStatsDays === 30 ? "month" : ""}"></div>
      <p class="day-detail home-muted" aria-live="polite">Tap a day for details.</p>
      <p class="day-legend home-muted">
        <span class="day-swatch level-zero"></span>0%
        <span class="day-swatch level-low"></span>&lt;50%
        <span class="day-swatch level-high"></span>50–99%
        <span class="day-swatch level-full"></span>100%
        · ✓ on time · ✗ not on time · – no goal · … today
      </p>
      <h4 class="stats-subhead">Weekly reps by exercise</h4>
      <div class="weekly-table-wrap"></div>
      <details class="stats-history">
        <summary>Workout history</summary>
        <ol></ol>
      </details>
    `;

    const strip = card.querySelector(".day-strip");
    const detail = card.querySelector(".day-detail");
    member.days.forEach(day => {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = `day-cell level-${dayCellLevel(day)}${day.in_progress ? " today" : ""}`;
      cell.innerHTML = `<span class="day-num">${new Date(`${day.date}T00:00:00`).getDate()}</span><span class="day-icon">${dayIcon(day)}</span>`;
      const description = dayDescription(day);
      cell.title = description;
      cell.setAttribute("aria-label", description);
      cell.onclick = () => {
        strip.querySelectorAll(".day-cell").forEach(c => c.classList.remove("selected"));
        cell.classList.add("selected");
        detail.textContent = `${description}${day.scheduled ? " · " + exerciseSummary(day) : ""}`;
      };
      strip.appendChild(cell);
    });

    card.querySelector(".weekly-table-wrap").appendChild(renderWeeklyTable(member.weekly));

    const history = card.querySelector(".stats-history ol");
    member.days.slice().reverse().filter(day => day.scheduled).forEach(day => {
      const item = document.createElement("li");
      item.innerHTML = `
        <b>${escapeHtml(shortDay(day.date))}</b>
        <span>${pct(day.completion)} · ${day.in_progress ? (day.on_time ? "✓ done" : "… in progress") : (day.on_time ? "✓ on time" : "✗ not on time")}</span>
        <span class="home-muted">${escapeHtml(exerciseSummary(day))}</span>
      `;
      history.appendChild(item);
    });
    if (!history.children.length) {
      history.outerHTML = `<p class="home-muted">No days with a goal in this range yet.</p>`;
    }

    container.appendChild(card);
  });
}

function exerciseSummary(day) {
  return day.exercises
    .filter(e => e.scheduled)
    .map(e => `${e.name} ${e.logged}/${e.daily_target}${e.carryover ? ` (+${e.carryover} carried)` : ""}`)
    .join(", ");
}

function renderWeeklyTable(weekly) {
  if (!weekly.length) {
    const empty = document.createElement("p");
    empty.className = "home-muted";
    empty.textContent = "No check-ins in this range.";
    return empty;
  }
  const weeks = [...new Set(weekly.map(w => w.week_start))].sort();
  const exercises = [...new Set(weekly.map(w => w.exercise))].sort();
  const table = document.createElement("table");
  table.className = "weekly-table";
  table.innerHTML = `
    <caption class="visually-hidden">Reps per exercise for each week (weeks start Monday)</caption>
    <thead><tr><th scope="col">Exercise</th>${weeks.map(w => `<th scope="col">w/c ${escapeHtml(shortDay(w, { day: "numeric", month: "short" }))}</th>`).join("")}</tr></thead>
    <tbody>${exercises.map(exercise => `
      <tr><th scope="row">${escapeHtml(exercise)}</th>${weeks.map(week => {
        const found = weekly.find(w => w.week_start === week && w.exercise === exercise);
        return `<td>${found ? found.reps : "–"}</td>`;
      }).join("")}</tr>`).join("")}
    </tbody>
  `;
  return table;
}
