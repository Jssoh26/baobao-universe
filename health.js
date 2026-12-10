/* ---------------------------------------------------------------------------
   Health page: today's energy and nutrition for both partners (as far as
   each has chosen to share), meal logging, weight, water, activity, the
   health profile, targets and sharing switches.

   The database owns every number: totals, targets and calories burned come
   back from the RPCs. This page only collects input and draws results.
--------------------------------------------------------------------------- */

let healthInfo = null;      // get_my_health()
let healthDay = null;       // get_health_day(date)
let healthDate = null;      // ISO date being viewed (null = today)
let foodEditing = null;     // entry id being edited
const healthWaterAdded = [];

const MEAL_LABEL = { breakfast: "🌅 Breakfast", lunch: "☀️ Lunch", dinner: "🌙 Dinner", snack: "🍪 Snack" };
const ACTIVITY_LABEL = {
  walk: "🚶 Walk", run: "🏃 Run", cycle: "🚴 Cycle", swim: "🏊 Swim", yoga: "🧘 Yoga", stretch: "🤸 Stretch",
  dance: "💃 Dance", hiit: "🔥 HIIT", plank: "🧱 Plank", step: "👣 Steps", other: "✨ Other"
};
const NUTRIENT_FIELDS = [
  ["calories", "kcal", "Calories"], ["protein_g", "g", "Protein"], ["carbs_g", "g", "Carbs"], ["fat_g", "g", "Fat"],
  ["sugar_g", "g", "Sugar"], ["fibre_g", "g", "Fibre"], ["sodium_mg", "mg", "Sodium"], ["sat_fat_g", "g", "Sat. fat"]
];

function hEl(id) {
  return document.getElementById(id);
}

function healthSay(message, isError = false) {
  const element = hEl("healthStatus");
  if (!element) return;
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

async function healthRpc(name, args = {}) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

async function loadHealth() {
  if (!window.baobao?.coupleId) return;
  try {
    const [info, day] = await Promise.all([
      healthRpc("get_my_health"),
      healthRpc("get_health_day", { p_date: healthDate })
    ]);
    healthInfo = info;
    healthDay = day;
    healthSay("");
    renderHealthAll();
  } catch (error) {
    healthSay(uiError(error), true);
    uiState(hEl("healthMembers"), "error", "Couldn't load your health page. Try ↻ Refresh.");
  }
  loadFoodBotStatus();
  if (typeof loadTrends === "function" && document.getElementById("healthPanelTrends")?.hidden === false) loadTrends();
}

async function reloadHealthDay() {
  try {
    healthDay = await healthRpc("get_health_day", { p_date: healthDate });
    renderHealthToday();
    renderFoodList();
    renderHealthHomeTile();
  } catch (error) {
    healthSay(uiError(error), true);
  }
}

function renderHealthAll() {
  if (!healthInfo || !healthDay) return;
  hEl("healthDayLine").textContent = `Days follow ${healthDay.timezone}. Estimates, not medical advice.`;
  renderHealthToday();
  renderFoodList();
  renderHealthProfile();
  renderHealthTargets();
  renderHealthSharing();
  renderWeightList();
  renderHealthHomeTile();
  if (!hEl("foodItems").children.length) addFoodItemRow();
}

/* ------------------------------ today ------------------------------ */

function shiftHealthDay(step) {
  if (!healthDay) return;
  const base = healthDay.date;
  const next = uiAddDays(base, step);
  if (next > healthDay.today) return;
  healthDate = next === healthDay.today ? null : next;
  reloadHealthDay();
}

function healthBar(value, goal, kind, label) {
  // kind: kcal (orange), protein (purple), limit (red when over), good (green)
  if (value === null || value === undefined) {
    return `<div class="hbar hbar-missing" role="img" aria-label="${uiEscape(label)}: nothing logged"><span></span></div>`;
  }
  if (!goal) {
    return `<div class="hbar hbar-${kind}" role="img" aria-label="${uiEscape(label)}: ${uiNum(value)}"><span style="width:0"></span></div>`;
  }
  const ratio = value / goal;
  const over = kind === "limit" ? ratio > 1 : kind === "kcal" ? ratio > 1.1 : false;
  const done = !over && ratio >= (kind === "limit" ? 2 : 0.95);
  const cls = over ? "over" : done ? "done" : kind;
  return `<div class="hbar hbar-${cls}" role="img" aria-label="${uiEscape(label)}: ${uiNum(value)} of ${uiNum(goal)}${over ? " (over)" : ""}">
    <span style="width:${Math.min(100, Math.round(ratio * 100))}%"></span></div>`;
}

function nutrientRow(label, value, goal, unit, kind, unknown = 0) {
  const missing = value === null || value === undefined;
  const goalText = goal ? ` / ${uiNum(goal)} ${unit}${kind === "limit" ? " max" : ""}` : ` ${unit}`;
  const over = !missing && goal && kind === "limit" && value > goal;
  return `<div class="nutrient-row${over ? " is-over" : ""}">
      <span class="nutrient-label">${label}</span>
      <span class="nutrient-value">${missing ? "—" : uiNum(value, 1)}${goalText}${over ? " ⚠️" : ""}${unknown ? ` <small class="home-muted" title="Some items had no value">(${unknown} unknown)</small>` : ""}</span>
      ${healthBar(missing ? null : value, goal, kind, label)}
    </div>`;
}

function memberHealthCard(member) {
  const name = `${member.avatar_emoji || "🐻"} ${member.display_name || "Partner"}`;
  const head = `<div class="exercise-board-head"><h2>${uiEscape(name)}${member.is_me ? " (you)" : ""}</h2>
    ${member.is_me ? `<span class="visibility-badge ${member.shared.summary ? "shared" : ""}">${member.shared.summary ? "Sharing totals" : "🔒 Private"}</span>` : ""}</div>`;
  if (!member.visible) {
    return `${head}<p class="home-muted">🔒 ${uiEscape(member.display_name || "Your partner")} keeps food and energy private. That's their choice to change in their own Profile tab.</p>`;
  }
  const t = member.target || {};
  const c = member.consumed;
  const eaten = c ? Number(c.calories) : null;
  const budget = member.budget_kcal;
  const remaining = member.remaining_kcal;
  const over = budget && eaten !== null && remaining < 0;
  const nothing = !c;

  const kcalStats = `
    <div class="energy-grid">
      <div class="energy-cell eaten"><span>Eaten</span><strong>${nothing ? "—" : uiNum(eaten)}</strong><small>kcal</small></div>
      <div class="energy-cell burned"><span>Burned</span><strong>${uiNum(member.burned_kcal)}</strong><small>kcal (exercise)</small></div>
      <div class="energy-cell target"><span>Target</span><strong>${t.calories ? uiNum(budget) : "—"}</strong><small>${member.count_exercise ? "kcal incl. exercise" : "kcal"}</small></div>
      <div class="energy-cell ${over ? "over" : "left"}"><span>${over ? "Over by" : "Left"}</span><strong>${t.calories ? uiNum(Math.abs(remaining)) : "—"}</strong><small>kcal</small></div>
    </div>
    ${healthBar(nothing ? null : eaten, budget, "kcal", "Calories eaten")}
    ${nothing ? `<p class="home-muted missing-note">Nothing logged ${healthDate ? "that day" : "yet today"}: shown in grey, not as zero.</p>` : ""}`;

  const macros = `
    <div class="nutrients">
      ${nutrientRow("Protein", c?.protein_g, t.protein_g, "g", "protein", c?.protein_unknown)}
      ${nutrientRow("Carbs", c?.carbs_g, t.carbs_g, "g", "carbs", c?.carbs_unknown)}
      ${nutrientRow("Fat", c?.fat_g, t.fat_g, "g", "fat", c?.fat_unknown)}
      <details class="nutrient-more"><summary>Fibre, sugar, sodium, saturated fat</summary>
        ${nutrientRow("Fibre", c?.fibre_g, t.fibre_g, "g", "good")}
        ${nutrientRow("Sugar", c?.sugar_g, t.sugar_max_g, "g", "limit")}
        ${nutrientRow("Sodium", c?.sodium_mg, t.sodium_max_mg, "mg", "limit")}
        ${nutrientRow("Sat. fat", c?.sat_fat_g, t.sat_fat_max_g, "g", "limit")}
      </details>
    </div>`;

  const extras = [];
  if (member.water_ml) extras.push(`💧 ${uiNum(member.water_ml)} ml${t.water_ml ? ` of ${uiNum(t.water_ml)}` : ""}`);
  if (member.weight_kg) extras.push(`⚖️ ${uiNum(member.weight_kg, 1)} kg`);
  const acts = (member.activities || []).map(a => `
      <li>${uiEscape(ACTIVITY_LABEL[a.activity] || a.activity)} · ${uiNum(a.amount)} ${a.unit} · ~${uiNum(a.kcal)} kcal
        ${member.is_me ? `<button type="button" class="link-btn" onclick="removeActivity('${a.id}')" aria-label="Remove this activity">Remove</button>` : ""}</li>`).join("");

  return `${head}${kcalStats}${macros}
    ${extras.length ? `<p class="health-extras">${extras.join(" · ")}</p>` : ""}
    ${acts ? `<ul class="activity-list">${acts}</ul>` : ""}
    ${!t.calories && member.is_me ? `<p class="home-muted">No targets yet: fill in your profile, or set your own.</p>` : ""}`;
}

function renderHealthToday() {
  if (!healthDay) return;
  const isToday = !healthDate;
  hEl("healthDayLabel").textContent = isToday ? "Today" : uiDayLabel(healthDay.date, { weekday: "long", day: "numeric", month: "short" });
  hEl("healthNextDay").disabled = isToday;
  const me = healthDay.members.find(m => m.is_me);
  hEl("healthSetupHint").hidden = Boolean(me?.has_profile);

  const container = hEl("healthMembers");
  container.innerHTML = "";
  healthDay.members.forEach(member => {
    const card = document.createElement("section");
    card.className = "home-card health-card" + (member.is_me ? " mine" : "");
    card.innerHTML = memberHealthCard(member);
    container.appendChild(card);
  });

  const water = me?.water_ml || 0;
  const goal = me?.target?.water_ml || healthInfo?.profile?.water_goal_ml;
  hEl("healthWaterLine").textContent = water
    ? `${uiNum(water)} ml ${isToday ? "today" : "that day"}${goal ? ` of about ${uiNum(goal)} ml` : ""}.`
    : "Optional. Tap to add a glass.";
  hEl("healthWaterUndo").hidden = !isToday || !(me?.water || []).length;
  // Quick-add only works on today.
  document.querySelectorAll("#healthPanelToday .health-quick button, #healthPanelToday .health-quick input, #healthPanelToday .health-quick select")
    .forEach(element => { element.disabled = !isToday; });
}

function renderHealthHomeTile() {
  const me = healthDay?.members?.find(m => m.is_me);
  const tile = hEl("homeHealthRemaining");
  if (!tile || !me) return;
  if (healthDate) return;
  if (!me.target?.calories) {
    tile.textContent = me.consumed ? uiNum(me.consumed.calories) : "—";
    hEl("homeHealthLabel").textContent = me.consumed ? "kcal eaten today" : "Set up Health";
    return;
  }
  tile.textContent = uiNum(Math.abs(me.remaining_kcal));
  hEl("homeHealthLabel").textContent = me.remaining_kcal < 0 ? "kcal over today" : "kcal left today";
}

async function addWater(ml) {
  try {
    const result = await healthRpc("add_my_water", { p_ml: ml, p_client_key: uiRequestId() });
    showToast(`💧 +${ml} ml (${uiNum(result.total_ml)} ml today)`, "good");
    await reloadHealthDay();
  } catch (error) {
    showToast(uiError(error), "error");
  }
}

async function undoWater() {
  const me = healthDay?.members?.find(m => m.is_me);
  const last = (me?.water || []).at(-1);
  if (!last) return;
  try {
    await healthRpc("delete_my_water", { p_id: last.id });
    showToast(`Removed ${last.ml} ml.`);
    await reloadHealthDay();
  } catch (error) {
    showToast(uiError(error), "error");
  }
}

async function submitWeight(event) {
  event.preventDefault();
  const kg = Number(hEl("healthWeightInput").value);
  if (!(kg >= 25 && kg <= 400)) {
    showToast("Weight should be between 25 and 400 kg.", "error");
    return false;
  }
  try {
    await healthRpc("log_my_weight", { p_kg: kg, p_date: null });
    hEl("healthWeightInput").value = "";
    showToast("⚖️ Weight saved. Only you can see it unless you share it.", "good");
    await loadHealth();
  } catch (error) {
    showToast(uiError(error), "error");
  }
  return false;
}

async function submitActivity(event) {
  event.preventDefault();
  const activity = hEl("healthActivityName").value;
  let unit = hEl("healthActivityUnit").value;
  if (activity === "steps") unit = "steps";
  const amount = Math.round(Number(hEl("healthActivityAmount").value));
  if (!(amount >= 1)) {
    showToast("Enter how much you did.", "error");
    return false;
  }
  try {
    const result = await healthRpc("log_my_activity", {
      p_activity: activity, p_unit: unit, p_amount: amount, p_client_key: uiRequestId()
    });
    hEl("healthActivityAmount").value = "";
    showToast(`Logged · about ${uiNum(result.kcal)} kcal burned`, "good");
    await reloadHealthDay();
    if (typeof refreshFitnessQuietly === "function") refreshFitnessQuietly();
  } catch (error) {
    showToast(uiError(error), "error");
  }
  return false;
}

async function removeActivity(id) {
  if (!confirm("Remove this activity?")) return;
  try {
    await healthRpc("delete_my_activity", { p_id: id });
    await reloadHealthDay();
  } catch (error) {
    showToast(uiError(error), "error");
  }
}

// Steps are counted, everything else is timed.
document.addEventListener("change", event => {
  if (event.target?.id !== "healthActivityName") return;
  const unit = hEl("healthActivityUnit");
  const steps = event.target.value === "steps";
  unit.value = steps ? "steps" : event.target.value === "plank" ? "seconds" : "minutes";
  unit.disabled = steps;
});

/* ------------------------------ food ------------------------------ */

function addFoodItemRow(item = {}) {
  const container = hEl("foodItems");
  const row = document.createElement("fieldset");
  row.className = "food-item";
  const index = container.children.length + 1;
  const field = (key, label, attrs) =>
    `<label><span>${label}</span><input data-k="${key}" ${attrs} value="${item[key] ?? ""}"></label>`;
  row.innerHTML = `
    <legend>Item ${index}</legend>
    <div class="food-item-main">
      <label class="food-name"><span>Food</span><input data-k="name" type="text" maxlength="80" placeholder="e.g. Chicken rice" value="${uiEscape(item.name || "")}"></label>
      <label class="food-portion"><span>Portion</span><input data-k="portion" type="text" maxlength="60" placeholder="1 plate" value="${uiEscape(item.portion || "")}"></label>
    </div>
    <div class="food-item-nums">
      ${field("calories", "kcal", 'type="number" min="0" max="5000" step="1" inputmode="decimal"')}
      ${field("protein_g", "Protein g", 'type="number" min="0" max="500" step="0.1" inputmode="decimal"')}
      ${field("carbs_g", "Carbs g", 'type="number" min="0" max="1000" step="0.1" inputmode="decimal"')}
      ${field("fat_g", "Fat g", 'type="number" min="0" max="500" step="0.1" inputmode="decimal"')}
    </div>
    <details class="food-item-more">
      <summary>More nutrients (optional)</summary>
      <div class="food-item-nums">
        ${field("sugar_g", "Sugar g", 'type="number" min="0" max="1000" step="0.1" inputmode="decimal"')}
        ${field("fibre_g", "Fibre g", 'type="number" min="0" max="200" step="0.1" inputmode="decimal"')}
        ${field("sodium_mg", "Sodium mg", 'type="number" min="0" max="50000" step="1" inputmode="decimal"')}
        ${field("sat_fat_g", "Sat. fat g", 'type="number" min="0" max="300" step="0.1" inputmode="decimal"')}
      </div>
    </details>
    <button type="button" class="link-btn food-item-remove" aria-label="Remove item ${index}">Remove</button>`;
  row.querySelector(".food-item-remove").addEventListener("click", () => {
    row.remove();
    if (!container.children.length) addFoodItemRow();
    renumberFoodItems();
    updateFoodTotal();
  });
  row.addEventListener("input", updateFoodTotal);
  container.appendChild(row);
  renumberFoodItems();
}

function renumberFoodItems() {
  [...hEl("foodItems").children].forEach((row, i) => {
    row.querySelector("legend").textContent = `Item ${i + 1}`;
    row.querySelector(".food-item-remove").hidden = hEl("foodItems").children.length === 1;
  });
}

function readFoodItems() {
  const items = [];
  const problems = [];
  [...hEl("foodItems").children].forEach((row, i) => {
    const item = {};
    row.querySelectorAll("input[data-k]").forEach(input => {
      const value = input.value.trim();
      if (value === "") return;
      item[input.dataset.k] = input.type === "number" ? Number(value) : value;
    });
    const blank = !item.name && item.calories === undefined;
    if (blank) return;
    if (!item.name) problems.push(`Item ${i + 1} needs a name.`);
    if (item.calories === undefined) problems.push(`Item ${i + 1} needs calories (a guess is fine).`);
    items.push(item);
  });
  if (!items.length) problems.push("Add at least one food with its calories.");
  return { items, problems };
}

function updateFoodTotal() {
  const { items } = readFoodItems();
  const kcal = items.reduce((sum, item) => sum + (Number(item.calories) || 0), 0);
  const protein = items.reduce((sum, item) => sum + (Number(item.protein_g) || 0), 0);
  hEl("foodFormTotal").textContent = kcal ? `About ${uiNum(kcal)} kcal · ${uiNum(protein, 1)} g protein` : "";
}

function resetFoodForm() {
  foodEditing = null;
  hEl("foodItems").innerHTML = "";
  addFoodItemRow();
  hEl("foodMeal").value = "";
  hEl("foodNote").value = "";
  hEl("foodFormTitle").textContent = "Log a meal";
  hEl("foodSubmit").textContent = "Save meal";
  hEl("foodCancelEdit").hidden = true;
  hEl("foodFormStatus").textContent = "";
  updateFoodTotal();
}

async function submitFood(event) {
  event.preventDefault();
  const status = hEl("foodFormStatus");
  const { items, problems } = readFoodItems();
  if (problems.length) {
    status.textContent = problems[0];
    status.classList.add("error");
    return false;
  }
  status.classList.remove("error");
  const button = hEl("foodSubmit");
  button.disabled = true;
  try {
    if (foodEditing) {
      await healthRpc("update_my_food_entry", {
        p_entry_id: foodEditing, p_meal: hEl("foodMeal").value || null, p_items: items, p_note: hEl("foodNote").value
      });
      showToast("Meal updated.", "good");
    } else {
      const result = await healthRpc("log_my_food", {
        p_meal: hEl("foodMeal").value || null, p_items: items, p_note: hEl("foodNote").value,
        p_client_key: uiRequestId(), p_log_date: healthDate
      });
      showToast(`🍽️ Saved · ${uiNum(result.calories)} kcal`, "good");
    }
    resetFoodForm();
    await reloadHealthDay();
    if (typeof refreshFitnessQuietly === "function") refreshFitnessQuietly();
  } catch (error) {
    status.textContent = uiError(error);
    status.classList.add("error");
  } finally {
    button.disabled = false;
  }
  return false;
}

function editFoodEntry(id) {
  const me = healthDay?.members?.find(m => m.is_me);
  const entry = me?.entries?.find(e => e.id === id);
  if (!entry) return;
  foodEditing = id;
  hEl("foodItems").innerHTML = "";
  entry.items.forEach(item => addFoodItemRow(item));
  hEl("foodMeal").value = entry.meal;
  hEl("foodNote").value = entry.note || "";
  hEl("foodFormTitle").textContent = "Edit meal";
  hEl("foodSubmit").textContent = "Save changes";
  hEl("foodCancelEdit").hidden = false;
  updateFoodTotal();
  hEl("foodForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function deleteFoodEntry(id) {
  if (!confirm("Remove this meal?")) return;
  try {
    await healthRpc("delete_my_food_entry", { p_entry_id: id });
    if (foodEditing === id) resetFoodForm();
    showToast("Meal removed.");
    await reloadHealthDay();
  } catch (error) {
    showToast(uiError(error), "error");
  }
}

function renderFoodList() {
  const list = hEl("foodList");
  const me = healthDay?.members?.find(m => m.is_me);
  hEl("foodListDay").textContent = healthDate ? uiDayLabel(healthDay.date) : "today";
  hEl("foodListTotal").textContent = me?.consumed ? `${uiNum(me.consumed.calories)} kcal` : "";
  const entries = me?.entries || [];
  if (!entries.length) {
    list.innerHTML = `<li class="ui-state ui-state-empty">🌱 No meals logged ${healthDate ? "that day" : "yet today"}.</li>`;
    return;
  }
  list.innerHTML = entries.map(entry => {
    const time = new Date(entry.eaten_at).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" });
    const badge = entry.ai_estimated
      ? `<span class="ai-badge conf-${entry.confidence || "medium"}" title="Estimated from a photo or message">📸 AI estimate${entry.confidence ? ` · ${entry.confidence} confidence` : ""}</span>`
      : "";
    const items = entry.items.map(item =>
      `<li>${uiEscape(item.name)}${item.portion ? ` <span class="home-muted">(${uiEscape(item.portion)})</span>` : ""}
         <span class="food-item-kcal">${uiNum(item.calories)} kcal${item.protein_g !== null ? ` · ${uiNum(item.protein_g, 1)} g protein` : ""}</span></li>`).join("");
    return `<li class="food-entry">
      <div class="food-entry-head">
        <strong>${MEAL_LABEL[entry.meal] || entry.meal}</strong>
        <span class="home-muted">${time} · ${uiNum(entry.calories)} kcal</span>
        ${badge}
      </div>
      <ul class="food-entry-items">${items}</ul>
      ${entry.note ? `<p class="home-muted">${uiEscape(entry.note)}</p>` : ""}
      <div class="entry-actions">
        <button type="button" onclick="editFoodEntry('${entry.id}')">✏️ Edit</button>
        <button type="button" class="danger" onclick="deleteFoodEntry('${entry.id}')">Remove</button>
      </div>
    </li>`;
  }).join("");
}

/* ------------------------------ profile ------------------------------ */

const listText = list => (list || []).join(", ");
const textList = text => String(text || "").split(",").map(s => s.trim()).filter(Boolean);

function renderHealthProfile() {
  const p = healthInfo?.profile || {};
  hEl("hpGoal").value = p.goal || "health";
  hEl("hpBirth").value = p.birth_date || "";
  hEl("hpBirth").max = healthInfo?.today || "";
  hEl("hpSex").value = p.sex && p.sex !== "unspecified" ? p.sex : "";
  hEl("hpHeight").value = p.height_cm ?? "";
  hEl("hpWeight").value = healthInfo?.weight?.kg ?? "";
  hEl("hpTargetWeight").value = p.target_weight_kg ?? "";
  hEl("hpPace").value = p.pace || "gentle";
  hEl("hpActivity").value = p.activity_level || "";
  hEl("hpExerciseDays").value = p.exercise_days ?? "";
  hEl("hpCountExercise").checked = Boolean(p.count_exercise);
  hEl("hpDiet").value = listText(p.diet);
  hEl("hpAllergies").value = listText(p.allergies);
  hEl("hpActivities").value = listText(p.activities);
  hEl("hpWater").value = p.water_goal_ml ?? "";
  togglePaceField();
}

function togglePaceField() {
  const goal = hEl("hpGoal").value;
  hEl("hpPace").disabled = !["lose", "gain"].includes(goal);
}
document.addEventListener("change", event => { if (event.target?.id === "hpGoal") togglePaceField(); });

async function submitHealthProfile(event) {
  event.preventDefault();
  const status = hEl("healthProfileStatus");
  const num = id => (hEl(id).value === "" ? null : Number(hEl(id).value));
  const payload = {
    goal: hEl("hpGoal").value,
    birth_date: hEl("hpBirth").value || null,
    sex: hEl("hpSex").value || "unspecified",
    height_cm: num("hpHeight"),
    weight_kg: num("hpWeight"),
    target_weight_kg: num("hpTargetWeight"),
    pace: hEl("hpPace").value,
    activity_level: hEl("hpActivity").value || null,
    exercise_days: num("hpExerciseDays"),
    count_exercise: hEl("hpCountExercise").checked,
    diet: textList(hEl("hpDiet").value),
    allergies: textList(hEl("hpAllergies").value),
    activities: textList(hEl("hpActivities").value),
    water_goal_ml: num("hpWater")
  };
  try {
    healthInfo = await healthRpc("save_my_health_profile", { p: payload });
    status.textContent = "Saved.";
    status.classList.remove("error");
    showToast("Profile saved.", "good");
    renderHealthProfile();
    renderHealthTargets();
    renderWeightList();
    await reloadHealthDay();
  } catch (error) {
    status.textContent = uiError(error);
    status.classList.add("error");
  }
  return false;
}

const GOAL_TEXT = {
  lose: "lose weight gently", maintain: "keep your weight steady", gain: "gain weight or muscle",
  fitness: "get fitter and stronger", health: "feel healthier"
};

function renderHealthTargets() {
  const box = hEl("healthTargets");
  const explain = hEl("healthTargetsExplain");
  const target = healthInfo?.target;
  const calc = healthInfo?.calculated;

  let notice = "";
  if (calc?.status === "incomplete") {
    notice = `<p class="home-muted">To estimate targets, add your ${calc.missing.join(", ")}.</p>`;
  } else if (calc?.status === "under_18") {
    notice = `<p class="home-muted">${uiEscape(calc.message)}</p>`;
  }

  if (!target) {
    box.innerHTML = notice || `<p class="home-muted">No targets yet.</p>`;
  } else {
    const rows = [
      ["Calories", target.calories, "kcal"], ["Protein", target.protein_g, "g"], ["Carbs", target.carbs_g, "g"],
      ["Fat", target.fat_g, "g"], ["Fibre", target.fibre_g, "g (at least)"], ["Sugar", target.sugar_max_g, "g (at most)"],
      ["Sodium", target.sodium_max_mg, "mg (at most)"], ["Sat. fat", target.sat_fat_max_g, "g (at most)"],
      ["Water", target.water_ml, "ml"]
    ].filter(([, value]) => value !== null && value !== undefined);
    box.innerHTML = `
      <p class="target-source">${target.source === "manual" ? "✍️ Your own targets" : "🧮 Estimated for you"} · since ${uiDayLabel(target.effective_from)}</p>
      <dl class="target-list">${rows.map(([label, value, unit]) => `<div><dt>${label}</dt><dd>${uiNum(value)} <small>${unit}</small></dd></div>`).join("")}</dl>
      ${notice}`;
    hEl("htCalories").value = target.calories ?? "";
    hEl("htProtein").value = target.protein_g ?? "";
    hEl("htCarbs").value = target.carbs_g ?? "";
    hEl("htFat").value = target.fat_g ?? "";
  }
  hEl("htUseCalculated").hidden = calc?.status !== "ok" || target?.source !== "manual";

  if (calc?.status === "ok") {
    const d = calc.details;
    const goal = healthInfo.profile?.goal;
    explain.innerHTML = `<ul>
      <li><b>Resting energy (BMR)</b> ≈ ${uiNum(calc.bmr)} kcal, from the Mifflin-St Jeor formula using your age, height, weight${healthInfo.profile?.sex && healthInfo.profile.sex !== "unspecified" ? " and sex" : " (an in-between value, since sex wasn't given)"}.</li>
      <li><b>Daily energy (TDEE)</b> ≈ ${uiNum(calc.tdee)} kcal = BMR × ${d.activity_factor} for your activity level.</li>
      <li><b>Goal</b>: to ${GOAL_TEXT[goal] || "stay healthy"}, ${d.goal_adjustment ? `${d.goal_adjustment > 0 ? "+" : "−"}${uiNum(Math.abs(d.goal_adjustment))} kcal a day (a gentle change: never more than 20% below your daily energy)` : "no adjustment"}.</li>
      <li><b>Protein</b> ${d.protein_per_kg} g per kg of ${d.protein_reference_kg} kg${Number(d.bmi) > 30 ? " (a reference weight used for higher BMIs)" : ""}. <b>Fat</b> about 30% of calories; <b>carbs</b> the rest.</li>
      <li><b>Limits</b> follow WHO advice: sugar under 10% of calories, saturated fat under 10%, sodium under 2,000 mg.</li>
      ${(d.notes || []).map(note => `<li>${uiEscape(note)}</li>`).join("")}
      <li>These are <b>estimates</b> for healthy adults, not medical advice. If you're pregnant, breastfeeding, managing a health condition or an eating disorder, please follow your doctor's or dietitian's guidance and set your own targets.</li>
    </ul>`;
  } else {
    explain.innerHTML = `<p class="home-muted">Targets use the Mifflin-St Jeor formula once your profile has your date of birth, height, weight and activity level.</p>`;
  }
}

async function submitManualTargets(event) {
  event.preventDefault();
  const num = id => (hEl(id).value === "" ? null : Number(hEl(id).value));
  const calories = num("htCalories");
  if (!(calories >= 1200)) {
    showToast("For safety, daily targets start at 1,200 kcal. A doctor or dietitian can help with anything lower.", "error");
    return false;
  }
  try {
    healthInfo = await healthRpc("set_my_targets", {
      p: { calories, protein_g: num("htProtein"), carbs_g: num("htCarbs"), fat_g: num("htFat") }
    });
    showToast("Your targets are saved (from today).", "good");
    renderHealthTargets();
    await reloadHealthDay();
  } catch (error) {
    showToast(uiError(error), "error");
  }
  return false;
}

async function useCalculatedTargets() {
  try {
    healthInfo = await healthRpc("use_calculated_targets");
    showToast("Using the estimated targets again.", "good");
    renderHealthTargets();
    await reloadHealthDay();
  } catch (error) {
    showToast(uiError(error), "error");
  }
}

function renderHealthSharing() {
  const s = healthInfo?.sharing || {};
  hEl("shareSummary").checked = Boolean(s.share_summary);
  hEl("shareFood").checked = Boolean(s.share_food);
  hEl("shareGoals").checked = Boolean(s.share_goals);
  hEl("shareWeight").checked = Boolean(s.share_weight);
}

async function saveHealthSharing() {
  const status = hEl("healthSharingStatus");
  try {
    const sharing = await healthRpc("set_my_health_sharing", {
      p_summary: hEl("shareSummary").checked, p_food: hEl("shareFood").checked,
      p_weight: hEl("shareWeight").checked, p_goals: hEl("shareGoals").checked
    });
    healthInfo.sharing = sharing;
    const on = [sharing.share_summary && "totals", sharing.share_food && "meals", sharing.share_goals && "goals",
      sharing.share_weight && "weight"].filter(Boolean);
    status.textContent = on.length ? `Your partner can see: ${on.join(", ")}.` : "Everything is private.";
    status.classList.remove("error");
    await reloadHealthDay();
  } catch (error) {
    status.textContent = uiError(error);
    status.classList.add("error");
    renderHealthSharing();
  }
}

function renderWeightList() {
  const list = hEl("healthWeightList");
  const weights = healthInfo?.weights || [];
  if (!weights.length) {
    list.innerHTML = `<li class="ui-state ui-state-empty">🌱 No weights yet. Weighing in is optional.</li>`;
    return;
  }
  list.innerHTML = weights.slice(0, 14).map(w => `<li><span>${uiDayLabel(w.date)}</span><strong>${uiNum(w.kg, 1)} kg</strong>
      <button type="button" class="link-btn" onclick="deleteWeight('${w.date}')" aria-label="Delete the weight for ${uiDayLabel(w.date)}">Delete</button></li>`).join("");
}

async function deleteWeight(date) {
  if (!confirm("Delete this weight entry?")) return;
  try {
    await healthRpc("delete_my_weight", { p_date: date });
    await loadHealth();
  } catch (error) {
    showToast(uiError(error), "error");
  }
}

async function deleteHealthData(event) {
  event.preventDefault();
  const typed = hEl("healthDeleteConfirm").value.trim();
  if (typed !== "DELETE") {
    showToast("Type DELETE (in capitals) to confirm.", "error");
    return false;
  }
  if (!confirm("Delete all your health data? This can't be undone.")) return false;
  try {
    await healthRpc("delete_my_health_data", { p_confirm: typed });
    hEl("healthDeleteConfirm").value = "";
    showToast("Your health data was deleted.", "good");
    resetFoodForm();
    await loadHealth();
  } catch (error) {
    showToast(uiError(error), "error");
  }
  return false;
}

/* ------------------------------ food bot ------------------------------ */

async function loadFoodBotStatus() {
  const state = hEl("foodBotState");
  if (!state) return;
  const { data, error } = await db.rpc("my_food_bot_status");
  if (error) {
    // The bot's database part may not be installed yet.
    state.textContent = "The food bot isn't set up yet.";
    hEl("foodBotConsent").hidden = true;
    return;
  }
  hEl("foodBotConsent").hidden = false;
  state.textContent = data.linked
    ? `✅ Linked${data.username ? ` as @${data.username}` : ""} since ${uiDayLabel(String(data.linked_at).slice(0, 10))}.${data.group_linked ? " Your group is linked too." : ""}`
    : "Not linked yet.";
  hEl("foodBotUnlinkButton").hidden = !data.linked;
  hEl("foodBotLinkButton").textContent = data.linked ? "🔗 Link again" : "🔗 Link the food bot";
}

async function createFoodBotCode(purpose) {
  if (!hEl("foodBotAgree").checked) {
    showToast("Please tick the box first, so you know where photos go.", "error");
    hEl("foodBotAgree").focus();
    return;
  }
  const { data, error } = await db.rpc("create_food_bot_code", { p_purpose: purpose, p_consent: true });
  if (error) {
    showToast(uiError(error), "error");
    return;
  }
  const bot = typeof FOOD_BOT_USERNAME === "string" ? FOOD_BOT_USERNAME : "";
  const personal = purpose === "nutrition";
  hEl("foodBotCodeBox").hidden = false;
  hEl("foodBotCode").textContent = personal ? `/start ${data.code}` : `/linkgroup ${data.code}`;
  hEl("foodBotCodeHelp").textContent = personal
    ? `Send this to ${bot ? "@" + bot : "the food bot"} in a private chat:`
    : "Add the food bot to your private group, then post this in the group yourself:";
  const link = hEl("foodBotDeepLink");
  link.hidden = !bot;
  if (bot) {
    link.href = personal ? `https://t.me/${bot}?start=${data.code}` : `https://t.me/${bot}?startgroup=link`;
    link.textContent = personal ? "Open Telegram and link" : "Add the bot to a group";
  }
  hEl("foodBotCodeExpiry").textContent =
    `Works once, until ${new Date(data.expires_at).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}.`;
}

async function unlinkFoodBot() {
  if (!confirm("Unlink the food bot? It will stop logging for you, and any pending estimates are discarded.")) return;
  const { error } = await db.rpc("unlink_my_food_bot");
  if (error) {
    showToast(uiError(error), "error");
    return;
  }
  hEl("foodBotCodeBox").hidden = true;
  showToast("Food bot unlinked.");
  loadFoodBotStatus();
}

/* ------------------------------ lifecycle ------------------------------ */

function resetHealth() {
  healthInfo = null;
  healthDay = null;
  healthDate = null;
  foodEditing = null;
  ["healthMembers", "foodList", "healthTargets", "healthWeightList", "trendsCharts"].forEach(id => {
    if (hEl(id)) hEl(id).innerHTML = "";
  });
  if (hEl("foodItems")) hEl("foodItems").innerHTML = "";
  if (hEl("healthProfileForm")) hEl("healthProfileForm").reset();
  if (hEl("foodBotCodeBox")) hEl("foodBotCodeBox").hidden = true;
  if (hEl("homeHealthRemaining")) hEl("homeHealthRemaining").textContent = "—";
}
