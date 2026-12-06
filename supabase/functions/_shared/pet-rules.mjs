// Xiaobaobao cloud pet rules. Care itself (energy, happiness, friendship,
// meals, naps, play) is the extension's own life.js, unchanged. This module
// adds what only the cloud pet has: care counters, growth stages and
// keepsakes. Every counter only ever goes up — time away never costs
// anything — and everything is derived from care and friendship.
import { XiaobaobaoLife } from "./xiaobaobao-life.mjs";

export const ACCESSORIES = ["none", "crown", "bow", "star", "halo", "headphones", "scarf"];
export const ACTION_TYPES = ["feed", "cuddle", "play", "nap", "wake", "tick", "wear"];
const CARE = new Set(["feed", "cuddle", "play", "nap"]);

export const GROWTH = [
  { key: "cub", title: "Tiny cub", from: 0, scale: 1.0 },
  { key: "explorer", title: "Little explorer", from: 20, scale: 1.1 },
  { key: "buddy", title: "Galaxy buddy", from: 45, scale: 1.2 },
  { key: "guardian", title: "Universe guardian", from: 80, scale: 1.3 },
];

export const KEEPSAKES = [
  { key: "first_snack", icon: "🍙", title: "First snack", hint: "Feed him once", met: (p) => p.feeds >= 1 },
  { key: "first_cuddle", icon: "♡", title: "First cuddle", hint: "Give him a cuddle", met: (p) => p.cuddles >= 1 },
  { key: "tucked_in", icon: "☾", title: "Tucked in", hint: "Let him take a nap", met: (p) => p.naps >= 1 },
  { key: "favourite_fan", icon: "🍔", title: "Favourite-food fan", hint: "Share his favourite food 3 times", met: (p) => p.favorites >= 3 },
  { key: "playmate", icon: "⚽", title: "Playmate", hint: "Play together 5 times", met: (p) => p.plays >= 5 },
  { key: "snack_collector", icon: "🥟", title: "Snack collector", hint: "10 snacks in total", met: (p) => p.feeds >= 10 },
  { key: "cuddle_champion", icon: "💞", title: "Cuddle champion", hint: "10 cuddles in total", met: (p) => p.cuddles >= 10 },
  { key: "week_of_care", icon: "✦", title: "A week of care", hint: "Care for him on 7 different days (any days, no streak needed)", met: (p) => p.careDays >= 7 },
  { key: "growing_closer", icon: "🌱", title: "Growing closer", hint: "Friendship 20", met: (_p, f) => f >= 20 },
  { key: "good_friends", icon: "🌟", title: "Good friends", hint: "Friendship 45", met: (_p, f) => f >= 45 },
  { key: "trusted_companion", icon: "👑", title: "Trusted companion", hint: "Friendship 80", met: (_p, f) => f >= 80 },
];

function emptyProgress() {
  return { feeds: 0, favorites: 0, cuddles: 0, plays: 0, naps: 0, careDays: 0, lastCareDay: null, unlocked: {} };
}

function cleanProgress(raw) {
  const p = { ...emptyProgress(), ...(raw && typeof raw === "object" ? raw : {}) };
  for (const k of ["feeds", "favorites", "cuddles", "plays", "naps", "careDays"]) {
    p[k] = Number.isFinite(p[k]) && p[k] >= 0 ? Math.floor(p[k]) : 0;
  }
  p.unlocked = p.unlocked && typeof p.unlocked === "object" ? { ...p.unlocked } : {};
  return p;
}

function unlock(progress, friendship, nowIso) {
  const added = [];
  for (const k of KEEPSAKES) {
    if (!progress.unlocked[k.key] && k.met(progress, friendship)) {
      progress.unlocked[k.key] = nowIso;
      added.push(k.key);
    }
  }
  return added;
}

export function normalizePetState(raw, now = Date.now()) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    life: XiaobaobaoLife.normalize(s.life, now),
    accessory: ACCESSORIES.includes(s.accessory) ? s.accessory : "crown",
    progress: cleanProgress(s.progress),
  };
}

export function newPetState(now = Date.now()) {
  const state = normalizePetState(null, now);
  return state;
}

// A browser's local profile becomes a cloud pet. Its snack count is kept as
// care history so keepsakes reflect care that already happened.
export function stateFromExtensionProfile(profile, accessory, now = Date.now()) {
  if (!profile || typeof profile !== "object" || profile.schema !== 1 || typeof profile.energy !== "number"
      || JSON.stringify(profile).length > 12000) {
    const error = new Error("That is not a valid Xiaobaobao profile.");
    error.status = 400;
    throw error;
  }
  const state = normalizePetState({ life: profile, accessory }, now);
  state.progress.feeds = state.life.snacks;
  unlock(state.progress, state.life.friendship, new Date(now).toISOString());
  return state;
}

export function validateAction(action) {
  if (!action || typeof action !== "object") return "Missing action.";
  if (typeof action.action_id !== "string" || !/^[A-Za-z0-9:_-]{8,80}$/.test(action.action_id)) return "Missing or invalid action_id.";
  if (!ACTION_TYPES.includes(action.type)) return "Unknown action.";
  if (action.type === "wear" && !ACCESSORIES.includes(action.accessory)) return "Unknown accessory.";
  return null;
}

export function applyPetAction(rawState, action, { now = Date.now(), today = null, random = Math.random } = {}) {
  const state = normalizePetState(rawState, now);
  const progress = state.progress;
  const wasAsleep = state.life.napUntil > now;
  let event = null;
  let food = null;

  if (action.type === "wear") {
    state.accessory = action.accessory;
    event = "wear";
  } else {
    const lifeAction = { type: action.type };
    if (action.type === "feed") {
      food = Object.hasOwn(XiaobaobaoLife.foods, action.food) ? action.food : "onigiri";
      lifeAction.food = food;
    }
    if (action.type === "tick") {
      lifeAction.elapsedMs = Number(action.elapsedMs) || 0;
      lifeAction.autonomy = Boolean(action.autonomy);
      lifeAction.busy = Boolean(action.busy);
    }
    const result = XiaobaobaoLife.transition(state.life, lifeAction, now, random);
    state.life = result.state;
    event = result.event;

    if (action.type === "feed") {
      progress.feeds++;
      if (event === "favorite") progress.favorites++;
    }
    if (action.type === "cuddle") progress.cuddles++;
    if (action.type === "play") progress.plays++;
    if (action.type === "nap" && !wasAsleep) progress.naps++;
    if (CARE.has(action.type) && today && progress.lastCareDay !== today) {
      progress.careDays++;
      progress.lastCareDay = today;
    }
  }

  const unlocked = unlock(progress, state.life.friendship, new Date(now).toISOString());
  return { state, result: { type: action.type, event, food, unlocked } };
}

export function growthFor(friendship) {
  let index = 0;
  GROWTH.forEach((g, i) => { if (friendship >= g.from) index = i; });
  const stage = GROWTH[index];
  const next = GROWTH[index + 1] || null;
  const progress = next ? Math.min(1, (friendship - stage.from) / (next.from - stage.from)) : 1;
  return { ...stage, index, next: next ? { title: next.title, at: next.from } : null, progress };
}

// What clients display. Reading never changes the stored pet.
export function petView(rawState, now = Date.now()) {
  const state = normalizePetState(rawState, now);
  const { profile } = XiaobaobaoLife.transition(state.life, { type: "get" }, now);
  return {
    profile,
    accessory: state.accessory,
    accessories: ACCESSORIES,
    foods: XiaobaobaoLife.foods,
    favorites: state.life.favorites,
    growth: growthFor(profile.friendship),
    counters: {
      feeds: state.progress.feeds, favorites: state.progress.favorites, cuddles: state.progress.cuddles,
      plays: state.progress.plays, naps: state.progress.naps, careDays: state.progress.careDays,
    },
    keepsakes: KEEPSAKES.map((k) => ({
      key: k.key, icon: k.icon, title: k.title, hint: k.hint, unlocked_at: state.progress.unlocked[k.key] || null,
    })),
  };
}
