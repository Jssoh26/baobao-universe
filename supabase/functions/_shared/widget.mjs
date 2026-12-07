// Home-screen widget feed. A phone widget (Scriptable on iPhone, KWGT on
// Android) calls GET /functions/v1/widget with its private widget link
// token and gets back one person's own summary: days together, today's
// exercise for both partners, their Xiaobaobao and today's plans.
//
// The token is the only credential. It is made on the Our Space page, stored
// hashed, and can be replaced or turned off there. Everything returned is
// what that person already sees on the website; calendar data comes from the
// real google-calendar handler, so partner sharing settings apply as usual.
import { petView } from "./pet-rules.mjs";
import { zonedMidnight } from "./google-calendar.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "x-widget-token, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const MOODS = {
  sleeping: "☾ Resting",
  sleepy: "☾ Feeling sleepy",
  delighted: "♡ Delighted",
  content: "✦ Content",
  curious: "✧ Curious",
};

// Same defaults as the website's "Free together" (8 am–11 pm, 1 hour+).
const TOGETHER = { from: 8, to: 23, min: 60 };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function timeIn(ms, timeZone) {
  return new Intl.DateTimeFormat("en-SG", { timeZone, hour: "numeric", minute: "2-digit" })
    .format(new Date(ms)).replace(/\s/g, " ").toLowerCase();
}

function exerciseFor(member) {
  if (!member) return null;
  const balances = member.balances || [];
  const due = balances.reduce((sum, b) => sum + b.daily_target + b.carryover, 0);
  const done = balances.reduce((sum, b) => sum + Math.min(b.logged, b.daily_target + b.carryover), 0);
  return {
    name: member.display_name || "Partner",
    emoji: member.avatar_emoji || "🐻",
    has_goal: due > 0,
    percent: due ? Math.round((done / due) * 100) : null,
    done,
    due,
    left: balances.filter((b) => b.remaining > 0).map((b) => ({ name: b.name, left: b.remaining })),
  };
}

function petFor(snapshot, now) {
  const pet = snapshot?.pet;
  if (!pet) return null;
  const view = petView(pet.state, now);
  const p = view.profile;
  return {
    name: pet.name || "Xiaobaobao",
    mood: p.mood,
    mood_label: MOODS[p.mood] || MOODS.content,
    happiness: Math.round(p.happiness),
    energy: Math.round(p.energy),
    friendship: Math.round(p.friendship),
    stage: view.growth.title,
    nap_minutes_left: p.asleep ? Math.ceil(p.napRemainingMs / 60_000) : 0,
  };
}

// Items still ahead (or happening now) today, soonest first.
function upcoming(items, today, nowMs) {
  return items
    .filter((i) => (i.all_day ? i.start <= today && today < i.end : Date.parse(i.end) > nowMs))
    .sort((a, b) => (a.all_day === b.all_day ? String(a.start).localeCompare(String(b.start)) : a.all_day ? -1 : 1));
}

function describeItem(item, timeZone, nowMs) {
  if (item.all_day) return { all_day: true, time: "All day", title: item.title || "Busy" };
  const start = Date.parse(item.start);
  return {
    all_day: false,
    now: start <= nowMs,
    time: start <= nowMs ? `Now–${timeIn(Date.parse(item.end), timeZone)}` : timeIn(start, timeZone),
    title: item.title || "Busy",
  };
}

// First stretch today when neither of us is busy (as on the website).
export function freeTogetherToday(mine, partner, today, timeZone, nowMs, prefs = TOGETHER) {
  const busy = [...mine.filter((i) => i.busy !== false), ...partner];
  if (busy.some((i) => i.all_day && i.start <= today && today < i.end)) return null;
  const midnight = zonedMidnight(today, timeZone).getTime();
  const step = 15 * 60_000;
  let start = midnight + prefs.from * 3_600_000;
  const end = midnight + prefs.to * 3_600_000;
  if (nowMs > start) start = Math.ceil(nowMs / step) * step;
  if (start >= end) return null;
  const blocks = busy.filter((i) => !i.all_day)
    .map((i) => [Date.parse(i.start), Date.parse(i.end)])
    .filter(([s, e]) => s < end && e > start)
    .sort((a, b) => a[0] - b[0]);
  let cursor = start;
  for (const [s, e] of blocks) {
    if (s > cursor && (s - cursor) / 60_000 >= prefs.min) return { start: cursor, end: s };
    cursor = Math.max(cursor, e);
    if (cursor >= end) return null;
  }
  return (end - cursor) / 60_000 >= prefs.min ? { start: cursor, end } : null;
}

function plansFor(events, summary, nowMs) {
  if (!events) return { state: "unavailable", next: [], more: 0, text: "📅 Calendar unavailable right now" };
  const tz = summary.timezone;
  const today = summary.today;
  const mineConnected = events.mine?.state === "connected";
  if (!mineConnected) {
    return {
      state: events.mine?.state || "not_connected", next: [], more: 0,
      text: events.mine?.state === "needs_reconnect" ? "📅 Reconnect your calendar in the app" : "📅 Connect a calendar in the app",
    };
  }
  const mine = upcoming(events.mine.items || [], today, nowMs);
  const next = mine.slice(0, 3).map((i) => describeItem(i, tz, nowMs));
  const partnerSharing = events.partner?.state === "sharing";
  let together = null;
  if (partnerSharing) {
    const slot = freeTogetherToday(events.mine.items || [], events.partner.items || [], today, tz, nowMs);
    together = slot ? `${timeIn(slot.start, tz)}–${timeIn(slot.end, tz)}` : null;
  }
  const first = next[0];
  const text = first
    ? `📅 ${first.time} ${first.title}${mine.length > 1 ? ` (+${mine.length - 1})` : ""}`
    : "📅 Nothing else planned today";
  return {
    state: "connected",
    next,
    more: Math.max(0, mine.length - next.length),
    free_together: together,
    partner_sharing: partnerSharing,
    text,
    together_text: partnerSharing ? (together ? `💞 Free together ${together}` : "💞 No free time together left today") : null,
  };
}

/**
 * rpc(name, args)       service-role RPC (widget_resolve, widget_summary, pet_get)
 * calendarEvents(userId, { from, days })  the google-calendar "events" result
 */
export function createWidgetHandler({ rpc, calendarEvents, now = () => Date.now(), appUrl = "", log = console }) {
  return async function handle(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET") return json({ error: "Use GET." }, 405);

    const url = new URL(request.url);
    const token = (request.headers.get("x-widget-token") || url.searchParams.get("t") || "").trim().toLowerCase();
    if (!/^[0-9a-f]{48}$/.test(token)) {
      return json({ error: "This isn't a widget link. Make one on the Our Space page." }, 401);
    }

    try {
      const userId = await rpc("widget_resolve", { p_token: token });
      if (!userId) {
        return json({ error: "This widget link was turned off or replaced. Make a new one on the Our Space page." }, 401);
      }
      const at = now();
      const summary = await rpc("widget_summary", { p_user_id: userId });
      const [snapshot, events] = await Promise.all([
        rpc("pet_get", { p_user_id: userId }).catch((error) => { log.error("widget pet", error?.message); return null; }),
        calendarEvents(userId, { from: summary.today, days: 1 }).catch((error) => { log.error("widget calendar", error?.message); return null; }),
      ]);

      const me = summary.members.find((m) => m.is_me);
      const partner = summary.members.find((m) => !m.is_me);
      const exercise = { me: exerciseFor(me), partner: exerciseFor(partner) };
      const pet = petFor(snapshot, at);
      const plans = plansFor(events, summary, at);
      const days = summary.days_together;

      const exerciseText = (e) => (e?.has_goal ? `${e.name} ${e.percent}%` : e ? `${e.name} –` : "");
      const petText = pet
        ? `🐻 ${pet.mood_label} · 😊${pet.happiness} ⚡${pet.energy} 💞${pet.friendship}`
        : "🐻 Adopt Xiaobaobao in the app";

      return json({
        updated_at: new Date(at).toISOString(),
        timezone: summary.timezone,
        today: summary.today,
        couple_name: summary.couple_name,
        together_since: summary.together_since,
        days_together: days,
        me: me ? { name: me.display_name, emoji: me.avatar_emoji } : null,
        partner: partner ? { name: partner.display_name, emoji: partner.avatar_emoji } : null,
        exercise,
        pet,
        plans,
        open_url: appUrl,
        // Ready-made lines for simple widgets (KWGT text items).
        lines: {
          days: days === null || days === undefined ? "💞 Set your anniversary in the app" : `💞 ${days} ${days === 1 ? "day" : "days"} together`,
          exercise: `💪 ${[exerciseText(exercise.me), exerciseText(exercise.partner)].filter(Boolean).join(" · ")}`,
          pet: petText,
          plans: plans.text,
          together: plans.together_text || "",
        },
      });
    } catch (error) {
      log.error("widget failed", error?.message);
      return json({ error: "Couldn't load the widget right now. Try again in a moment." }, 500);
    }
  };
}
