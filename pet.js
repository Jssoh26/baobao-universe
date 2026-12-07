/* ---------------------------------------------------------------------------
   Xiaobaobao on the website. The pet-sync Edge Function owns his saved
   progress and applies the extension's own care rules; this page shows him
   with the original pixel atlas (assets/xiaobaobao-main.webp, unchanged) and
   sends care actions with unique ids so retries never count twice.
--------------------------------------------------------------------------- */

const PET_ROWS = [6, 8, 8, 4, 5, 8, 6, 6, 6, 8, 8];
const PET_WEAR = { crown: "♛", bow: "🎀", star: "✦", halo: "◌", headphones: "🎧", scarf: "🧣" };
const PET_WEAR_LABEL = { none: "Nothing", crown: "Ruler's crown", bow: "Little bow", star: "Galaxy star", halo: "Soft halo", headphones: "Headphones", scarf: "Cosy scarf" };
const PET_FOOD_LABEL = { burger: "Burger", onigiri: "Onigiri", bun: "Bun", banana: "Banana", apple: "Apple", berries: "Berries", broccoli: "Broccoli", carrot: "Carrot" };
const PET_MOODS = {
  sleeping: ["☾ Resting", "A 5–15 minute nap restores his energy. Wake him gently whenever you like."],
  sleepy: ["☾ Feeling sleepy", "He favours slower strolls, sitting and a short nap."],
  delighted: ["♡ Delighted", "He has energy for little waves, bounces and play."],
  content: ["✦ Content", "He balances short strolls, reading and quiet company."],
  curious: ["✧ Curious", "He looks around, reads and gives small nearby paw gestures."]
};
const petReducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let petData = null;
let petBusy = false;
let petAnim = { mode: "idle", until: 0, frame: 0, lastFrame: 0 };
let petTimer = 0;
let petPoll = 0;
let petSelectedFood = null;

function petEl(id) {
  return document.getElementById(id);
}

function petSay(message, isError = false) {
  const element = petEl("petStatus");
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

// Care feedback shows inside the Care tab, next to the buttons that caused it.
const PET_NEXT_KEEPSAKES = 3;
let petKeepsakesOpen = false;

function togglePetKeepsakes() {
  petKeepsakesOpen = !petKeepsakesOpen;
  updatePetKeepsakeToggle();
}

function updatePetKeepsakeToggle() {
  const toggle = petEl("petKeepsakeToggle");
  petEl("petKeepsakes").classList.toggle("collapsed", !petKeepsakesOpen);
  toggle.setAttribute("aria-expanded", String(petKeepsakesOpen));
  toggle.textContent = petKeepsakesOpen ? "Show fewer" : `Show all ${toggle.dataset.total || ""} keepsakes`;
}

function petCareSay(message, isError = false) {
  const element = petEl("petCareFeedback");
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

function petStatsNow() {
  const p = petData?.pet?.view?.profile;
  return p ? { Happiness: p.happiness, Energy: p.energy, Friendship: p.friendship } : null;
}

// "Happiness +4 · Energy +10", from the stats before and after an action.
function petStatChanges(before, after) {
  if (!before || !after) return [];
  return Object.keys(after)
    .map(name => [name, Math.round(after[name]) - Math.round(before[name])])
    .filter(([, change]) => change !== 0)
    .map(([name, change]) => ({ name, change, text: `${name} ${change > 0 ? "+" : "−"}${Math.abs(change)}` }));
}

function bumpPetStats(changes) {
  const keys = { Happiness: "happiness", Energy: "energy", Friendship: "friendship" };
  changes.forEach(({ name, change }) => {
    document.querySelectorAll(`[data-stat="${keys[name]}"]`).forEach(element => {
      element.classList.remove("bump-up", "bump-down");
      void element.offsetWidth; // restart the animation
      element.classList.add(change > 0 ? "bump-up" : "bump-down");
    });
  });
}

function petPageActive() {
  return petEl("page8")?.classList.contains("active") && !document.hidden;
}

// Calls the pet-sync function. Network failures are marked retryable.
async function petInvoke(body) {
  let result;
  try {
    result = await db.functions.invoke("pet-sync", { body });
  } catch (error) {
    error.retryable = true;
    throw error;
  }
  if (result.error) {
    let message = result.error.message || "Something went wrong.";
    try {
      const payload = await result.error.context?.json?.();
      if (payload?.error) message = payload.error;
    } catch {}
    const error = new Error(message);
    error.retryable = /fetch|network|Failed to send/i.test(result.error.name || "") || result.error.name === "FunctionsFetchError";
    throw error;
  }
  return result.data;
}

async function loadPet(showStatus = false) {
  if (!window.baobao?.coupleId) return;
  try {
    const data = await petInvoke({ op: "state" });
    renderPet(data);
    if (showStatus) petSay("Up to date.");
  } catch (error) {
    petSay(error.message, true);
  }
  loadPetDevices();
  if (!petPoll) {
    // Picks up care given in Chrome while this page is open.
    petPoll = setInterval(() => { if (petPageActive() && !petBusy) loadPet(); }, 15000);
  }
}

async function adoptPet() {
  try {
    renderPet(await petInvoke({ op: "adopt" }));
    petSay("Xiaobaobao is here! 🐻");
  } catch (error) {
    petSay(error.message, true);
  }
}

async function petAction(type, extra = {}) {
  if (petBusy) return;
  petBusy = true;
  setPetButtons(true);
  const action = { action_id: crypto.randomUUID(), type, ...extra };
  const before = petStatsNow();
  playPet(type === "feed" ? "eat" : type === "cuddle" ? "wave" : type === "play" ? "dance" : type === "wake" ? "wake" : type === "nap" ? "sleep" : "happy",
          type === "feed" ? extra.food : null);
  try {
    let data;
    for (let attempt = 0; ; attempt++) {
      try {
        data = await petInvoke({ op: "action", action });
        break;
      } catch (error) {
        // Same action id on retry: the server applies it at most once.
        if (!error.retryable || attempt >= 2) throw error;
        await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    renderPet(data);
    const result = data.results?.[0]?.result || {};
    const unlocked = (result.unlocked || [])
      .map(key => data.pet.view.keepsakes.find(k => k.key === key))
      .filter(Boolean);
    const message = {
      feed: result.event === "favorite" ? "His favourite! ♡" : "Snack time. Nom.",
      cuddle: "A warm little cuddle.", play: "A happy little dance!", nap: "Shh… a short nap.",
      wake: "Awake again, with a stretch.", wear: "Wardrobe updated."
    }[type];
    const changes = type === "wear" ? [] : petStatChanges(before, petStatsNow());
    bumpPetStats(changes);
    const effect = changes.length
      ? ` ${changes.map(c => c.text).join(" · ")}.`
      : (type === "cuddle" || type === "play") ? " (No change this time: happiness and friendship grow once a minute.)" : "";
    const text = unlocked.length ? `${message}${effect} New keepsake: ${unlocked.map(k => `${k.icon} ${k.title}`).join(", ")}!` : `${message}${effect}`;
    petCareSay(text);
    if (result.event === "favorite") playPet("happy");
  } catch (error) {
    petCareSay(error.message, true);
  } finally {
    petBusy = false;
    setPetButtons(false);
  }
}

function setPetButtons(disabled) {
  document.querySelectorAll("[data-pet-action], #petWardrobe button, #petFoods button").forEach(button => { button.disabled = disabled; });
}

/* ------------------------------ render ------------------------------ */

function renderPet(data) {
  petData = data;
  const hasPet = Boolean(data?.pet);
  petEl("petAdopt").hidden = hasPet;
  petEl("petMain").hidden = !hasPet;
  renderPartnerPet(data?.partner);
  if (!hasPet) return;

  const view = data.pet.view;
  const p = view.profile;
  const [label, help] = PET_MOODS[p.mood] || PET_MOODS.content;
  petEl("petMood").textContent = label;
  petEl("petMoodHelp").textContent = help;
  petEl("petBond").textContent = p.bond;
  for (const [id, value] of [["Happy", p.happiness], ["Energy", p.energy], ["Friend", p.friendship]]) {
    petEl(`pet${id}`).value = value;
    petEl(`pet${id}Text`).textContent = `${Math.round(value)}%`;
    petEl(`petCare${id}`).textContent = `${Math.round(value)}%`;
  }
  petEl("petNap").textContent = p.asleep
    ? `Napping · about ${Math.max(1, Math.ceil(p.napRemainingMs / 60000))} minute(s) left.`
    : "His mood is a little game state, not a reading of your emotions.";
  petEl("petSubtitle").textContent = `${view.growth.title} · ${p.snacks} snacks shared`;

  renderPetFoods(view);
  document.querySelector('[data-pet-action="wake"]').hidden = !p.asleep;
  document.querySelector('[data-pet-action="nap"]').hidden = p.asleep;

  const wardrobe = petEl("petWardrobe");
  wardrobe.innerHTML = "";
  view.accessories.forEach(key => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(view.accessory === key));
    button.innerHTML = `<span aria-hidden="true">${key === "none" ? "○" : PET_WEAR[key]}</span> ${escapeHtml(PET_WEAR_LABEL[key])}`;
    button.onclick = () => petAction("wear", { accessory: key });
    wardrobe.appendChild(button);
  });

  const g = view.growth;
  petEl("petStage").textContent = `${g.title}`;
  petEl("petStageNext").textContent = g.next ? `· ${g.next.title} at friendship ${g.next.at}` : "· fully grown, with all the love in the universe";
  petEl("petStageBar").setAttribute("aria-valuenow", String(Math.round(g.progress * 100)));
  petEl("petStageBar").setAttribute("aria-label", `Progress to ${g.next ? g.next.title : "full growth"}`);
  petEl("petStageBar").querySelector("span").style.width = `${Math.round(g.progress * 100)}%`;
  const c = view.counters;
  petEl("petCounters").innerHTML = [
    ["🍙", c.feeds, "snacks"], ["♡", c.cuddles, "cuddles"], ["⚽", c.plays, "plays"],
    ["☾", c.naps, "naps"], ["📅", c.careDays, c.careDays === 1 ? "day cared for" : "days cared for"]
  ].map(([icon, n, label]) => `<span class="pet-counter"><span aria-hidden="true">${icon}</span><b>${Number(n) || 0}</b> ${label}</span>`).join("");
  const unlockedCount = view.keepsakes.filter(k => k.unlocked_at).length;
  petEl("petKeepsakeCount").textContent = `${unlockedCount} of ${view.keepsakes.length}`;

  // Unlocked first, then the next few to aim for; the rest fold away.
  const list = petEl("petKeepsakes");
  list.innerHTML = "";
  const ordered = [...view.keepsakes.filter(k => k.unlocked_at), ...view.keepsakes.filter(k => !k.unlocked_at)];
  const shown = unlockedCount + PET_NEXT_KEEPSAKES;
  ordered.forEach((k, index) => {
    const item = document.createElement("li");
    item.className = (k.unlocked_at ? "unlocked" : "locked") + (index >= shown ? " extra" : "");
    item.innerHTML = `<span class="pet-keepsake-icon" aria-hidden="true">${k.unlocked_at ? k.icon : "🔒"}</span>
      <span><b>${escapeHtml(k.title)}</b><br><span class="home-muted">${k.unlocked_at ? "Unlocked" : escapeHtml(k.hint)}</span></span>`;
    list.appendChild(item);
  });
  const toggle = petEl("petKeepsakeToggle");
  toggle.hidden = ordered.length <= shown;
  toggle.dataset.total = ordered.length;
  updatePetKeepsakeToggle();

  const figure = petEl("petFigure");
  figure.style.setProperty("--pet-growth", String(g.scale));
  setWear(petEl("petWear"), view.accessory, p.asleep);
  if (p.asleep && petAnim.mode !== "sleep") playPet("sleep");
  if (!p.asleep && petAnim.mode === "sleep") playPet("wake");
  startPetLoop();
}

// Foods as tap-to-choose chips; Feed uses the chosen one.
function renderPetFoods(view) {
  const container = petEl("petFoods");
  const foods = Object.entries(view.foods);
  if (!petSelectedFood || !view.foods[petSelectedFood]) {
    petSelectedFood = view.favorites.find(key => view.foods[key]) || foods[0]?.[0] || null;
  }
  if (container.childElementCount !== foods.length) {
    container.innerHTML = "";
    foods.forEach(([key, icon]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.food = key;
      button.setAttribute("role", "radio");
      const favourite = view.favorites.includes(key);
      button.innerHTML = `<span class="pet-food-icon" aria-hidden="true">${icon}</span><span>${escapeHtml(PET_FOOD_LABEL[key] || key)}</span>${favourite ? `<span class="pet-fav" title="His favourite">♡</span>` : ""}`;
      button.setAttribute("aria-label", `${PET_FOOD_LABEL[key] || key}${favourite ? ", his favourite" : ""}`);
      button.onclick = () => choosePetFood(key);
      container.appendChild(button);
    });
  }
  choosePetFood(petSelectedFood);
}

function choosePetFood(key) {
  petSelectedFood = key;
  const view = petData?.pet?.view;
  petEl("petFoods").querySelectorAll("button").forEach(button => {
    button.setAttribute("aria-checked", String(button.dataset.food === key));
  });
  const feed = document.querySelector('[data-pet-action="feed"]');
  if (view && key) feed.textContent = `Feed ${view.foods[key]} ${PET_FOOD_LABEL[key] || key}`;
}

function setWear(element, accessory, asleep) {
  element.textContent = PET_WEAR[accessory] || "";
  element.hidden = accessory === "none" || asleep;
  element.classList.toggle("scarf", accessory === "scarf");
}

function renderPartnerPet(partner) {
  const card = petEl("petPartner");
  card.hidden = !partner;
  if (!partner) return;
  petEl("petPartnerTitle").textContent = `${partner.display_name}'s Xiaobaobao`;
  if (!partner.pet) {
    petEl("petPartnerText").textContent = `${partner.display_name} hasn't adopted a Xiaobaobao yet.`;
    petEl("petPartnerSprite").style.backgroundPosition = "0 0";
    setWear(petEl("petPartnerWear"), "none", false);
    return;
  }
  const v = partner.pet.view;
  const [label] = PET_MOODS[v.profile.mood] || PET_MOODS.content;
  petEl("petPartnerText").textContent =
    `${label} · ${v.growth.title} · friendship ${Math.round(v.profile.friendship)}% · ${v.profile.snacks} snacks`;
  petEl("petPartnerSprite").style.backgroundPosition = v.profile.asleep ? "-288px 0" : "0 0";
  setWear(petEl("petPartnerWear"), v.accessory, v.profile.asleep);
}

/* --------------------------- animation --------------------------- */
// Only original frames and whole-body motion; the face and mouth are never redrawn.

function playPet(mode, food = null) {
  const durations = { eat: 2600, happy: 1800, dance: 2600, wave: 1800, wake: 1700, sleep: Infinity };
  petAnim = { mode, until: performance.now() + (durations[mode] ?? 1500), frame: 0, lastFrame: 0 };
  const foodEl = petEl("petFood");
  foodEl.hidden = mode !== "eat";
  if (mode === "eat") foodEl.textContent = petData?.pet?.view.foods[food] || "🍙";
  startPetLoop();
}

function petFrame(now) {
  if (petAnim.mode !== "sleep" && now > petAnim.until) {
    petAnim.mode = "idle";
    petEl("petFood").hidden = true;
  }
  const mode = petAnim.mode;
  const rate = mode === "sleep" ? 500 : 160;
  if (now - petAnim.lastFrame < rate) return;
  petAnim.lastFrame = now;

  let row = 0, sequence = null;
  if (mode === "sleep") sequence = [3, 3, 3, 3];
  else if (mode === "wake") sequence = [3, 2, 3, 0];
  else row = { eat: 6, happy: 4, dance: 5, wave: 7 }[mode] ?? 0;
  const count = sequence ? sequence.length : PET_ROWS[row];
  petAnim.frame = petReducedMotion.matches ? 0 : (petAnim.frame + 1) % count;
  const source = sequence ? sequence[petAnim.frame] : petAnim.frame;
  petEl("petSprite").style.backgroundPosition = `${-source * 96}px ${-row * 104}px`;

  let motion = "none";
  if (!petReducedMotion.matches) {
    if (mode === "sleep") motion = `translateY(${petAnim.frame % 2}px) rotate(-7deg)`;
    else if (mode === "wake") motion = `rotate(${[-4, 3, -2, 0][petAnim.frame]}deg)`;
    else if (mode === "dance") motion = `translateY(${petAnim.frame % 2 ? -3 : 0}px)`;
  }
  petEl("petSprite").style.transform = motion;

  const snore = petEl("petSnore");
  snore.hidden = mode !== "sleep";
  if (!snore.hidden) snore.textContent = "Z".repeat((Math.floor(now / 1400) % 3) + 1);
  const asleep = petData?.pet?.view.profile.asleep;
  petEl("petWear").hidden = mode === "sleep" || asleep || petData?.pet?.view.accessory === "none";
}

// Animates only while the Pet page is on screen (about 6 updates a second
// idle, 2 asleep); stops completely otherwise.
function startPetLoop() {
  if (petTimer || !petData?.pet) return;
  petTimer = setInterval(() => {
    if (!petPageActive()) {
      clearInterval(petTimer);
      petTimer = 0;
      return;
    }
    petFrame(performance.now());
  }, 80);
}

document.addEventListener("visibilitychange", () => {
  if (petPageActive()) {
    startPetLoop();
    loadPet();
  }
});

/* ---------------------------- devices ---------------------------- */

async function createPetPairCode() {
  const { data, error } = await db.rpc("create_pet_pair_code");
  if (error) {
    petSay(error.message, true);
    return;
  }
  petEl("petPairBox").hidden = false;
  petEl("petPairCode").textContent = data.code;
  petEl("petPairExpiry").textContent =
    `Works once, until ${new Date(data.expires_at).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" })}. ` +
    "If you already have a Xiaobaobao in Chrome, the extension will ask which one to keep.";
}

async function loadPetDevices() {
  const { data, error } = await db.rpc("my_pet_devices");
  const list = petEl("petDevices");
  list.innerHTML = "";
  if (error) return;
  const active = (data || []).filter(d => !d.revoked_at);
  if (!active.length) {
    list.innerHTML = `<li class="home-muted">No linked browsers. Everything in the extension stays on that computer.</li>`;
    return;
  }
  active.forEach(device => {
    const item = document.createElement("li");
    item.className = "exercise-log";
    const seen = device.last_seen_at
      ? new Date(device.last_seen_at).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
      : "not yet";
    item.innerHTML = `<span><b>${escapeHtml(device.name)}</b> <span class="home-muted">· last synced ${escapeHtml(seen)}${device.import_choice ? "" : " · waiting for you to choose which Xiaobaobao to keep"}</span></span>`;
    const revoke = document.createElement("button");
    revoke.type = "button";
    revoke.className = "danger";
    revoke.textContent = "Unlink";
    revoke.setAttribute("aria-label", `Unlink ${device.name}`);
    revoke.onclick = async () => {
      if (!confirm(`Unlink ${device.name}? Xiaobaobao stays in that browser as he is now, but stops syncing.`)) return;
      const { error: revokeError } = await db.rpc("revoke_pet_device", { p_device_id: device.id });
      petSay(revokeError ? revokeError.message : `${device.name} unlinked.`, Boolean(revokeError));
      loadPetDevices();
    };
    item.appendChild(revoke);
    list.appendChild(item);
  });
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-pet-action]");
  if (!button) return;
  const type = button.dataset.petAction;
  petAction(type, type === "feed" ? { food: petSelectedFood } : {});
});
