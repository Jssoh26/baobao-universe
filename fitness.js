/* ---------------------------------------------------------------------------
   Baobao Fit page: Xiaobaobao the fitness companion.

   The server owns every number: EXP, level, form, streak, challenge
   progress and unlocks come from get_my_fitness() / get_couple_fitness(),
   which compute them from the real logs. This page only shows them, logs
   activity through the same RPCs as the rest of the app, and changes
   choices (outfit, rest days, custom challenges).
--------------------------------------------------------------------------- */

let fitData = null;        // get_my_fitness()
let fitCouple = null;      // get_couple_fitness()
let fitLoading = false;
let fitCelebrateReturn = null;
const fitStages = {};

const FIT_SLOTS = [
  ["style", "👕 Style"], ["background", "🖼️ Background"], ["head", "🎩 Head"],
  ["neck", "🎀 Neck"], ["paws", "🧤 Paws"], ["aura", "✨ Aura"]
];
const FIT_UNIT = { reps: "reps", seconds: "s", minutes: "min", steps: "steps" };
const FIT_WEEKDAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const FIT_FORM_NAMES = { normal: "Normal", fit: "Fit", buff: "Buff", strong: "Strong", legendary: "Legendary" };
const FIT_ACTIVITY_SUGGESTIONS = ["push-ups", "squats", "sit-ups", "lunges", "burpees", "plank", "walk", "run", "cycle",
  "swim", "yoga", "stretch", "dance", "skipping", "steps"];

function fEl(id) {
  return document.getElementById(id);
}

function fitSay(message, isError = false) {
  const element = fEl("fitStatus");
  if (!element) return;
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

async function fitRpc(name, args = {}) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

function fitPageActive() {
  return document.getElementById("page11")?.classList.contains("active");
}

function fitStage(id) {
  const host = fEl(id);
  if (!host) return null;
  if (!fitStages[id] || fitStages[id].host !== host) {
    fitStages[id] = fitArtCreate(host, { size: id === "fitStage" || id === "fitCelebrateStage" ? "large" : "medium" });
  }
  return fitStages[id];
}

/* ------------------------------ loading ------------------------------ */

async function loadFitness() {
  if (!window.baobao?.coupleId || fitLoading) return;
  fitLoading = true;
  if (!fitData) {
    uiState(fEl("fitChallenges"), "loading", "Loading today's challenges…");
    uiState(fEl("fitPartner"), "loading", "Loading…");
  }
  fEl("page11")?.setAttribute("aria-busy", "true");
  try {
    const [mine, couple] = await Promise.all([fitRpc("get_my_fitness"), fitRpc("get_couple_fitness")]);
    fitData = mine;
    fitCouple = couple;
    fitSay("");
    renderFitness();
    if (fitPageActive() && (fitData.level_up || fitData.form_up)) openFitCelebrate();
  } catch (error) {
    fitSay(uiError(error), true);
    if (!fitData) {
      uiState(fEl("fitChallenges"), "error", "Couldn't load Baobao Fit. Try ↻ Refresh.");
      uiState(fEl("fitPartner"), "error", "Couldn't load.");
    }
  } finally {
    fitLoading = false;
    fEl("page11")?.removeAttribute("aria-busy");
  }
}

// After logging anywhere in the app: update quietly and say what was earned.
async function refreshFitnessQuietly() {
  if (!window.baobao?.coupleId) return;
  const before = fitData;
  try {
    const mine = await fitRpc("get_my_fitness");
    fitData = mine;
    if (fitCouple?.members) {
      fitCouple.members = fitCouple.members.map(m => (m.is_me ? { ...m, ...pickFitPublic(mine) } : m));
    }
    renderFitness();
    if (before) fitAnnounce(before, mine);
  } catch (error) {
    console.warn("Baobao Fit refresh failed:", error);
  }
}

function pickFitPublic(view) {
  const { level, total_exp, exp_in_level, exp_for_next, form, next_form, active_days_30, streak, ascensions, equipped, rest_today } = view;
  return { level, total_exp, exp_in_level, exp_for_next, form, next_form, active_days_30, streak, ascensions, equipped, rest_today };
}

// Toasts for EXP earned, challenges done and level-ups (from server numbers).
function fitAnnounce(before, after) {
  const gained = (after.total_exp ?? 0) - (before.total_exp ?? 0);
  const doneBefore = new Set([...(before.challenges || []), ...(before.custom_challenges || [])].filter(c => c.done).map(c => c.id));
  const newlyDone = [...(after.challenges || []), ...(after.custom_challenges || [])].filter(c => c.done && !doneBefore.has(c.id));
  if (newlyDone.length) {
    showToast(`🎯 ${newlyDone.map(c => c.title).join(", ")}: done! +${newlyDone.reduce((s, c) => s + (c.exp || 0), 0)} EXP`, "good");
    fitArtCelebrate(fitStages.fitStage);
  } else if (gained > 0) {
    showToast(`🐻 +${gained} EXP for Xiaobaobao`, "good", 2400);
  }
  if (after.level_up || after.form_up) {
    if (fitPageActive()) openFitCelebrate();
    else showToast(`🎉 Level ${after.level}! See 🏆 Baobao Fit.`, "good", 4000);
  }
}

function resetFitness() {
  fitData = null;
  fitCouple = null;
  closeFitCelebrate(false);
  ["fitChallenges", "fitCustomList", "fitPartner", "fitWardrobe", "fitRecent", "fitForms", "fitRules", "fitAscend",
    "fitNextForm", "fitUnlocks", "fitRestList"].forEach(id => {
    if (fEl(id)) fEl(id).innerHTML = "";
  });
  if (fEl("homeFitLevel")) fEl("homeFitLevel").textContent = "—";
  if (fEl("homeFitLabel")) fEl("homeFitLabel").textContent = "Baobao Fit level";
  fitSay("");
}

/* ------------------------------ rendering ------------------------------ */

function renderFitness() {
  if (!fitData) return;
  renderFitHome();
  renderFitHero();
  renderFitNext();
  renderFitUnlocks();
  renderFitPartner();
  renderFitChallenges();
  renderFitCustom();
  renderFitWardrobe();
  renderFitRest();
  renderFitRecent();
  renderFitForms();
  renderFitRules();
  renderFitAscend();
  fitArtStart();
}

function renderFitHome() {
  if (fEl("homeFitLevel")) fEl("homeFitLevel").textContent = `Lv ${fitData.level}`;
  if (fEl("homeFitLabel")) {
    const streak = fitData.streak > 1 ? ` · 🔥 ${fitData.streak}` : "";
    fEl("homeFitLabel").textContent = `Baobao Fit · ${fitData.form?.name || "Normal"}${streak}`;
  }
}

function fitMyLabel() {
  return `Xiaobaobao, level ${fitData.level}, ${fitData.form?.name || "Normal"} form`;
}

function renderFitHero() {
  const d = fitData;
  fitArtApply(fitStage("fitStage"), d, fitMyLabel());
  fEl("fitLevel").textContent = d.ascensions ? `Level ${d.level} ${"★".repeat(Math.min(d.ascensions, 5))}` : `Level ${d.level}`;
  fEl("fitForm").textContent = `${FIT_FORM_LOOK[d.form?.key]?.emoji || "🌱"} ${d.form?.name || "Normal"}`;
  const pct = d.max_level ? 100 : Math.max(0, Math.min(100, Math.round((d.exp_in_level / Math.max(1, d.exp_for_next)) * 100)));
  fEl("fitExpFill").style.width = `${pct}%`;
  fEl("fitExpBar").setAttribute("aria-valuenow", String(pct));
  fEl("fitExpBar").setAttribute("aria-valuetext", d.max_level ? "Maximum level" : `${d.exp_in_level} of ${d.exp_for_next} EXP`);
  fEl("fitExpLine").textContent = d.max_level
    ? "Level 300: the top! Ascension is ready in 🗺️ Journey."
    : `${uiNum(d.exp_in_level)} / ${uiNum(d.exp_for_next)} EXP to level ${d.level + 1}`;
  fEl("fitStreak").textContent = d.streak ? `${d.streak} day${d.streak === 1 ? "" : "s"}` : "—";
  fEl("fitActive30").textContent = `${d.active_days_30} / 30`;
  fEl("fitTotal").textContent = uiNum(d.total_exp);

  let mood;
  if (d.rest_today) mood = "😴 Rest day: Xiaobaobao is recharging. Rest is part of getting stronger.";
  else if ((d.inactive_days || 0) >= (fitData.rules?.decay_grace_days ?? 3)) {
    mood = `🐻 Xiaobaobao misses moving with you. Any activity today earns a +${fitData.rules?.welcome_back ?? 20} EXP welcome-back bonus.`;
  } else if (d.streak >= 7) mood = `🔥 ${d.streak}-day streak! Every 7 days earns +${fitData.rules?.streak_week ?? 25} EXP.`;
  else if (d.streak > 0) mood = `👏 ${d.streak} day${d.streak === 1 ? "" : "s"} in a row. Keep it gentle and steady.`;
  else mood = "🌱 Log any activity today to start a streak.";
  fEl("fitMood").textContent = mood;
}

function renderFitNext() {
  const d = fitData;
  const box = fEl("fitNextForm");
  const next = d.next_form;
  if (!next) {
    box.innerHTML = `<p><b>${FIT_FORM_LOOK.legendary.emoji} Legendary</b>: the final form. Years of steady effort!</p>
      <p class="home-muted">Forms are kept once reached.</p>`;
    return;
  }
  const levelPct = Math.min(100, Math.round((d.level / next.min_level) * 100));
  const daysPct = Math.min(100, Math.round((d.active_days_30 / next.min_active_days) * 100));
  box.innerHTML = `
    <p><b>${FIT_FORM_LOOK[next.key]?.emoji || ""} ${uiEscape(next.name)}</b>: ${uiEscape(next.description)}</p>
    <div class="fit-req">
      <span>Level ${Math.min(d.level, next.min_level)} / ${next.min_level}</span>
      <div class="fit-bar small" role="progressbar" aria-label="Level towards ${uiEscape(next.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${levelPct}"><span style="width:${levelPct}%"></span></div>
    </div>
    <div class="fit-req">
      <span>Active days in the last 30: ${Math.min(d.active_days_30, next.min_active_days)} / ${next.min_active_days}</span>
      <div class="fit-bar small" role="progressbar" aria-label="Active days towards ${uiEscape(next.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${daysPct}"><span style="width:${daysPct}%"></span></div>
    </div>
    <p class="home-muted">Both are needed. Forms are kept once reached, even after a break.</p>`;
}

function fitUnlockText(item) {
  if (item.unlock_ascension > 0) return "Ascend once";
  if (item.unlock_form) return `Reach ${FIT_FORM_NAMES[item.unlock_form] || item.unlock_form}`;
  return `Level ${item.unlock_level}`;
}

function fitUnlockOrder(item) {
  const formLevel = { fit: 20, buff: 60, strong: 120, legendary: 200 };
  if (item.unlock_ascension > 0) return 100000;
  if (item.unlock_form) return formLevel[item.unlock_form] ?? 500;
  return item.unlock_level;
}

function renderFitUnlocks() {
  const locked = (fitData.inventory || []).filter(i => !i.owned).sort((a, b) => fitUnlockOrder(a) - fitUnlockOrder(b));
  const list = fEl("fitUnlocks");
  if (!locked.length) {
    list.innerHTML = `<li class="home-muted">You've unlocked everything. Legendary!</li>`;
    return;
  }
  list.innerHTML = locked.slice(0, 4).map(item => `
    <li><span class="fit-unlock-art">${fitArtItemPreview(item)}</span>
      <span><b>${uiEscape(item.name)}</b><small>${uiEscape(fitUnlockText(item))}</small></span></li>`).join("");
}

function renderFitPartner() {
  const box = fEl("fitPartner");
  const partner = (fitCouple?.members || []).find(m => !m.is_me);
  if (!partner) {
    box.innerHTML = `<p class="home-muted">When your partner joins, their Xiaobaobao appears here.</p>`;
    delete fitStages.fitPartnerStage;
    return;
  }
  if (!fEl("fitPartnerStage")) {
    box.innerHTML = `<div id="fitPartnerStage" class="fit-stage-host"></div><div class="fit-partner-info"></div>`;
  }
  const name = partner.display_name || "Your partner";
  fitArtApply(fitStage("fitPartnerStage"), partner,
    `${name}'s Xiaobaobao, level ${partner.level}, ${partner.form?.name || "Normal"} form`);
  box.querySelector(".fit-partner-info").innerHTML = `
    <p><b>${uiEscape(name)}</b></p>
    <p>Level ${partner.level}${partner.ascensions ? ` ${"★".repeat(Math.min(partner.ascensions, 5))}` : ""} ·
      ${FIT_FORM_LOOK[partner.form?.key]?.emoji || ""} ${uiEscape(partner.form?.name || "Normal")}</p>
    <p class="home-muted">${partner.rest_today ? "😴 Resting today" : partner.streak ? `🔥 ${partner.streak}-day streak` : "Ready for the next workout"}
      · ${partner.active_days_30} active days this month</p>`;
}

function fitProgressText(c) {
  const unit = FIT_UNIT[c.kind] || "";
  const progress = Math.floor(Number(c.progress) || 0);
  return `${uiNum(Math.min(progress, c.target))} / ${uiNum(c.target)} ${unit}`;
}

function fitChallengeItem(c, custom) {
  const pct = Math.min(100, Math.round(((Number(c.progress) || 0) / Math.max(1, c.target)) * 100));
  const left = Math.max(1, Math.ceil(c.target - (Number(c.progress) || 0)));
  const label = uiEscape(c.title);
  const difficulty = custom ? "custom" : c.difficulty;
  return `
    <li class="fit-challenge ${c.done ? "done" : ""}" data-id="${c.id}">
      <div class="fit-challenge-head">
        <span class="fit-diff fit-diff-${difficulty}">${custom ? "Mine" : uiEscape(c.difficulty)}</span>
        <b>${label}</b>
        <span class="fit-exp">${c.done ? "✅ " : ""}+${c.exp} EXP</span>
      </div>
      <div class="fit-bar small" role="progressbar" aria-label="${label} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
      <div class="fit-challenge-foot">
        <span class="home-muted">${fitProgressText(c)}</span>
        ${c.done ? `<span class="fit-done-note">Done for today 🎉</span>` : `
        <form class="fit-quick" onsubmit="return logFitChallenge(event, '${c.id}', ${custom})" novalidate>
          <label class="visually-hidden" for="fitQuick-${c.id}">Amount for ${label} (${FIT_UNIT[c.kind]})</label>
          <input id="fitQuick-${c.id}" type="number" min="1" max="${c.kind === "steps" ? 100000 : 10000}" inputmode="numeric" value="${left}">
          <span class="fit-quick-unit" aria-hidden="true">${FIT_UNIT[c.kind]}</span>
          <button type="submit" class="upload-btn">Log</button>
        </form>`}
        ${custom ? `<button type="button" class="link-btn" onclick="archiveCustomChallenge('${c.id}')" aria-label="Remove ${label}">Remove</button>` : ""}
      </div>
    </li>`;
}

function renderFitChallenges() {
  const list = fEl("fitChallenges");
  const items = fitData.challenges || [];
  if (fitData.rest_today && !items.length) {
    list.innerHTML = `<li class="ui-state ui-state-empty">😴 Rest day: no challenges today. Enjoy it!</li>`;
  } else if (!items.length) {
    list.innerHTML = `<li class="ui-state ui-state-empty">🌱 No challenges yet. Try ↻ Refresh.</li>`;
  } else {
    list.innerHTML = items.map(c => fitChallengeItem(c, false)).join("");
  }
}

function renderFitCustom() {
  const items = fitData.custom_challenges || [];
  fEl("fitCustomList").innerHTML = items.length
    ? items.map(c => fitChallengeItem(c, true)).join("")
    : `<li class="ui-state ui-state-empty">🌱 None yet. Add one below: a daily target for anything you like.</li>`;
  const full = items.length >= 5;
  fEl("fitCustomForm").querySelectorAll("input, select, button").forEach(el => { el.disabled = full; });
  const list = fEl("fitActivityList");
  if (list && !list.children.length) {
    list.innerHTML = FIT_ACTIVITY_SUGGESTIONS.map(a => `<option value="${a}"></option>`).join("");
  }
}

function renderFitWardrobe() {
  const d = fitData;
  fitArtApply(fitStage("fitWardrobeStage"), d, fitMyLabel());
  const equipped = d.equipped || {};
  fEl("fitWardrobe").innerHTML = FIT_SLOTS.map(([slot, title]) => {
    const items = (d.inventory || []).filter(i => i.slot === slot);
    return `
      <section class="home-card fit-slot" aria-labelledby="fitSlot-${slot}">
        <h2 id="fitSlot-${slot}">${title}</h2>
        <div class="fit-items">
          ${slot !== "style" && slot !== "background" ? `
            <button type="button" class="fit-item" aria-pressed="${!equipped[slot]}" onclick="equipFitItem('${slot}', null)">
              <span class="fit-item-emoji" aria-hidden="true">⭕</span><span class="fit-item-name">None</span>
            </button>` : ""}
          ${items.map(item => {
            const on = equipped[slot] === item.key;
            return item.owned
              ? `<button type="button" class="fit-item" aria-pressed="${on}" title="${uiEscape(item.description)}"
                   onclick="equipFitItem('${slot}', '${item.key}')">
                   ${fitArtItemPreview(item)}<span class="fit-item-name">${uiEscape(item.name)}</span>
                   ${on ? `<span class="fit-item-tag">Wearing</span>` : ""}
                 </button>`
              : `<button type="button" class="fit-item locked" aria-disabled="true" title="${uiEscape(item.description)}"
                   onclick="showToast('🔒 ${uiEscape(item.name)}: ${uiEscape(fitUnlockText(item))} to unlock.')">
                   ${fitArtItemPreview(item)}<span class="fit-item-name">${uiEscape(item.name)}</span>
                   <span class="fit-item-tag">🔒 ${uiEscape(fitUnlockText(item))}</span>
                 </button>`;
          }).join("")}
        </div>
      </section>`;
  }).join("");
}

function renderFitRest() {
  const d = fitData;
  const box = fEl("fitWeekdays");
  const chosen = new Set(d.rest_weekdays || []);
  box.querySelectorAll(".fit-weekday").forEach(el => el.remove());
  FIT_WEEKDAYS.forEach(([value, label]) => {
    const wrap = document.createElement("label");
    wrap.className = "fit-weekday";
    const disabled = !chosen.has(value) && chosen.size >= 3;
    wrap.innerHTML = `<input type="checkbox" value="${value}" ${chosen.has(value) ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${label}</span>`;
    wrap.querySelector("input").addEventListener("change", saveRestWeekdays);
    box.appendChild(wrap);
  });
  const dateInput = fEl("fitRestDate");
  if (d.today) {
    dateInput.min = d.today;
    dateInput.max = uiAddDays(d.today, 60);
  }
  const days = d.rest_days || [];
  fEl("fitRestList").innerHTML = days.length
    ? days.map(day => `<li><span>😴 ${uiDayLabel(day)}${day === d.today ? " (today)" : ""}</span>
        ${day > d.today ? `<button type="button" class="link-btn" onclick="removeRestDay('${day}')" aria-label="Remove rest day ${uiDayLabel(day)}">Remove</button>` : ""}</li>`).join("")
    : `<li class="home-muted">No one-off rest days planned.</li>`;
}

function renderFitRecent() {
  const rows = fitData.recent || [];
  fEl("fitRecent").innerHTML = rows.length
    ? rows.map(r => `<li><span class="fit-recent-day">${uiDayLabel(r.day, { day: "numeric", month: "short" })}</span>
        <span class="fit-recent-reason">${uiEscape(r.reason)}</span>
        <b class="${r.amount < 0 ? "minus" : "plus"}">${r.amount > 0 ? "+" : "−"}${uiNum(Math.abs(r.amount))}</b></li>`).join("")
    : `<li class="ui-state ui-state-empty">🌱 Nothing yet. Log a workout, walk or meal to earn EXP.</li>`;
}

function renderFitForms() {
  const current = fitData.form?.rank ?? 0;
  fEl("fitForms").innerHTML = (fitData.forms || []).map(f => `
    <li class="${f.rank <= current ? "reached" : ""}" ${f.rank === current ? 'aria-current="step"' : ""}>
      <span class="fit-form-emoji" aria-hidden="true">${FIT_FORM_LOOK[f.key]?.emoji || ""}</span>
      <b>${uiEscape(f.name)}</b>
      <small>${f.rank === 0 ? "Where everyone starts" : `Level ${f.min_level} + active ${f.min_active_days} of 30 days`}</small>
      ${f.rank <= current ? `<span class="visually-hidden">(reached)</span>` : ""}
    </li>`).join("");
}

function renderFitRules() {
  const r = fitData.rules || {};
  const rows = [
    ["Any activity logged that day", `+${r.active_day}`],
    [`Reps (every ${r.reps_per_exp})`, `+1, up to ${r.reps_cap} a day`],
    ["Timed activity (per minute)", `+1, up to ${r.minutes_cap} a day`],
    [`Steps (every ${uiNum(r.steps_per_exp)})`, `+1, up to ${r.steps_cap} a day`],
    ["A meal logged (any meal, any size)", `+${r.food_logged}`],
    ["Water target reached", `+${r.water_goal}`],
    ["Daily challenges", `+${r.challenge_easy} / +${r.challenge_medium} / +${r.challenge_hard}`],
    ["Your own challenge done", `+${r.custom_challenge} each, once a day`],
    ["Every 7-day streak", `+${r.streak_week}`],
    ["First active day after a break", `+${r.welcome_back}`],
    [`After ${r.decay_grace_days} unplanned inactive days`,
      `−${r.decay_small} a day (−${r.decay_medium} after 2 weeks, −${r.decay_large} after a month), never below your level`]
  ];
  fEl("fitRules").innerHTML = `
    <table class="fit-rules-table">
      <caption class="visually-hidden">How EXP is earned</caption>
      <thead><tr><th scope="col">What</th><th scope="col">EXP</th></tr></thead>
      <tbody>${rows.map(([what, exp]) => `<tr><td>${uiEscape(what)}</td><td>${uiEscape(exp)}</td></tr>`).join("")}</tbody>
    </table>
    <p class="home-muted">Planned rest days never count as inactive. Meals earn the same EXP whatever you eat: logging is what counts.
      Level ${fitData.level} → ${fitData.level + 1} needs ${uiNum(40 + 3 * fitData.level)} EXP.</p>`;
}

function renderFitAscend() {
  const d = fitData;
  const box = fEl("fitAscend");
  const about = `Ascending starts a new journey at level 1 with a star ★, the Ascended halo and the Starry night
    background. You keep every reward and form.`;
  if (!d.can_ascend) {
    box.innerHTML = `<p class="home-muted">Unlocks at level 300 (you're level ${d.level}). ${about}</p>`;
    return;
  }
  box.innerHTML = `
    <p>${about}</p>
    <form onsubmit="return submitAscend(event)" class="inline-form" novalidate>
      <label class="gate-label" for="fitAscendConfirm">Type ASCEND to begin again</label>
      <div class="inline-row">
        <input id="fitAscendConfirm" type="text" autocomplete="off" required>
        <button class="upload-btn" type="submit">🌌 Ascend</button>
      </div>
    </form>`;
}

/* ------------------------------ actions ------------------------------ */

async function fitAction(run, success) {
  const before = fitData;
  try {
    await run();
    if (success) showToast(success, "good");
    const mine = await fitRpc("get_my_fitness");
    fitData = mine;
    renderFitness();
    if (before) fitAnnounce(before, mine);
    return true;
  } catch (error) {
    showToast(uiError(error), "error");
    return false;
  }
}

async function logFitChallenge(event, id, custom) {
  event.preventDefault();
  const list = custom ? fitData.custom_challenges : fitData.challenges;
  const c = (list || []).find(x => x.id === id);
  const form = event.target;
  const amount = Math.round(Number(form.querySelector("input").value));
  if (!c || !amount || amount < 1) {
    showToast("Enter how much you did.", "error");
    return false;
  }
  const button = form.querySelector("button");
  button.disabled = true;
  await fitAction(() => {
    if (c.kind === "reps" && c.exercise_id) {
      return fitRpc("log_my_exercise", { p_exercise_id: c.exercise_id, p_reps: amount, p_client_key: uiRequestId() });
    }
    const activity = c.kind === "steps" ? "steps" : c.activity;
    return fitRpc("log_my_activity", { p_activity: activity, p_unit: c.kind, p_amount: amount, p_client_key: uiRequestId() });
  });
  button.disabled = false;
  return false;
}

function equipFitItem(slot, key) {
  return fitAction(() => fitRpc("equip_fitness_item", { p_slot: slot, p_key: key }));
}

async function saveRestWeekdays() {
  const days = [...fEl("fitWeekdays").querySelectorAll("input:checked")].map(el => Number(el.value));
  await fitAction(() => fitRpc("set_fitness_rest_weekdays", { p_weekdays: days }), "😴 Weekly rest days saved");
}

async function submitRestDay(event) {
  event.preventDefault();
  const value = fEl("fitRestDate").value;
  if (!value) {
    showToast("Choose a date.", "error");
    return false;
  }
  const ok = await fitAction(() => fitRpc("add_fitness_rest_day", { p_date: value }), `😴 Rest day planned for ${uiDayLabel(value)}`);
  if (ok) fEl("fitRestDate").value = "";
  return false;
}

function removeRestDay(day) {
  return fitAction(() => fitRpc("remove_fitness_rest_day", { p_date: day }), "Rest day removed");
}

async function submitCustomChallenge(event) {
  event.preventDefault();
  const activity = fEl("fitCustomActivity").value.trim();
  const target = Math.round(Number(fEl("fitCustomTarget").value));
  const kind = fEl("fitCustomKind").value;
  if (!activity && kind !== "steps") {
    showToast("Name the exercise or activity.", "error");
    fEl("fitCustomActivity").focus();
    return false;
  }
  if (!target || target < 1) {
    showToast("Enter a daily target.", "error");
    fEl("fitCustomTarget").focus();
    return false;
  }
  const title = fEl("fitCustomTitle2").value.trim() || `${uiNum(target)} ${FIT_UNIT[kind]} of ${activity || "steps"}`;
  const ok = await fitAction(() => fitRpc("add_custom_challenge", {
    p_title: title, p_activity: activity || "steps", p_kind: kind, p_target: target
  }), "📝 Challenge added");
  if (ok) fEl("fitCustomForm").reset();
  return false;
}

function archiveCustomChallenge(id) {
  return fitAction(() => fitRpc("archive_custom_challenge", { p_id: id }), "Challenge removed");
}

async function submitAscend(event) {
  event.preventDefault();
  const confirmText = fEl("fitAscendConfirm").value.trim();
  if (confirmText !== "ASCEND") {
    showToast("Type ASCEND to confirm.", "error");
    return false;
  }
  try {
    fitData = await fitRpc("ascend_fitness", { p_confirm: confirmText });
    renderFitness();
    showToast("🌌 Ascended! A new journey begins.", "good", 5000);
    fitArtCelebrate(fitStages.fitStage);
  } catch (error) {
    showToast(uiError(error), "error");
  }
  return false;
}

/* ------------------------------ level-up celebration ------------------------------ */

function openFitCelebrate() {
  const dialog = fEl("fitCelebrate");
  if (!dialog || !fitData || !dialog.hidden) return;
  const up = fitData.level_up;
  fEl("fitCelebrateTitle").textContent = fitData.form_up ? `New form: ${fitData.form_up}!` : "Level up!";
  const parts = [];
  if (up) parts.push(`Level ${up.from} → ${up.to}`);
  if (fitData.form_up) parts.push(`Xiaobaobao is now ${fitData.form_up}`);
  const fresh = (fitData.inventory || []).filter(i => i.owned && i.unlock_level > (up?.from ?? fitData.level) && i.unlock_level <= fitData.level);
  if (fresh.length) parts.push(`Unlocked: ${fresh.map(i => i.name).join(", ")}`);
  fEl("fitCelebrateText").textContent = parts.join(" · ");
  fitCelebrateReturn = document.activeElement;
  dialog.hidden = false;
  const stage = fitStage("fitCelebrateStage");
  stage.key = "";
  fitArtApply(stage, fitData, fitMyLabel());
  fitArtCelebrate(stage);
  fitArtStart();
  fEl("fitCelebrateClose").focus();
}

async function closeFitCelebrate(ack = true) {
  const dialog = fEl("fitCelebrate");
  if (!dialog || dialog.hidden) return;
  dialog.hidden = true;
  if (fitCelebrateReturn?.focus) fitCelebrateReturn.focus();
  fitCelebrateReturn = null;
  if (!ack) return;
  try {
    await fitRpc("ack_fitness_level");
    if (fitData) {
      fitData.level_up = null;
      fitData.form_up = null;
    }
  } catch (error) {
    console.warn("Could not save the level-up as seen:", error);
  }
}

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && fEl("fitCelebrate") && !fEl("fitCelebrate").hidden) closeFitCelebrate();
  if (event.key === "Tab" && fEl("fitCelebrate") && !fEl("fitCelebrate").hidden) {
    event.preventDefault();
    fEl("fitCelebrateClose").focus();
  }
});

document.addEventListener("innertab", event => {
  if (event.detail?.name === "fit") fitArtStart();
});
