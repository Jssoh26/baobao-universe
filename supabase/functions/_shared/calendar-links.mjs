// Calendar links (iPhone/iCloud, Outlook, Google "secret address"): a
// read-only .ics feed the person pastes in. Used by the google-calendar
// Edge Function next to Google OAuth, with the same privacy rules: the link
// is stored encrypted, events are read server-side only, and partners only
// ever get what shareEvents() lets through.
//
// The iCalendar parser (ical.js) is passed in, so this file runs unchanged
// in Deno (npm:ical.js) and in the Node tests (node_modules).

export const MAX_LINKS = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_OCCURRENCES_SCANNED = 20_000;
const MAX_EVENTS = 2_000;

// Only well-known calendar hosts. A link is fetched by the server, so it
// must never point at anything else (no IP addresses, no internal hosts).
const ALLOWED_HOSTS = [
  /^p\d{1,3}-caldav\.icloud\.com$/,   // iCloud "Public Calendar" links
  /^calendar\.google\.com$/,          // Google "Secret address in iCal format"
  /^outlook\.office365\.com$/,        // Outlook "Publish calendar" (.ics)
  /^outlook\.live\.com$/,
];

export class LinkError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const HELP = {
  invalid: "That doesn't look like a calendar link. On iPhone: Calendar → Calendars → ⓘ next to the calendar → Public Calendar → Share Link → Copy.",
  host: "Only iCloud, Google or Outlook calendar links can be added.",
  broken: "This calendar link no longer works. It may have been turned off (Public Calendar switched off on the iPhone). Remove it and add the new link.",
  unreachable: "The calendar link didn't respond. Try again in a minute.",
  too_big: "This calendar is too large to read (over 5 MB).",
  not_calendar: "That link didn't return a calendar. Copy the link again from the Share Link option.",
};

export function linkErrorMessage(code) {
  return HELP[code] || HELP.unreachable;
}

// Accepts webcal:// or https:// links from the allowed hosts; returns the
// https URL to fetch.
export function normalizeLinkUrl(input) {
  const text = String(input || "").trim();
  if (!text || text.length > 2000) throw new LinkError("invalid", HELP.invalid);
  let url;
  try {
    url = new URL(text.replace(/^webcals?:\/\//i, "https://"));
  } catch {
    throw new LinkError("invalid", HELP.invalid);
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new LinkError("invalid", HELP.invalid);
  }
  if (!ALLOWED_HOSTS.some((re) => re.test(url.hostname.toLowerCase()))) throw new LinkError("host", HELP.host);
  url.hash = "";
  return url.toString();
}

// Fetches the feed text, following at most a few redirects, each of which
// must stay on an allowed host.
export async function fetchFeed(httpFetch, link) {
  let url = normalizeLinkUrl(link);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response;
    try {
      response = await httpFetch(url, {
        redirect: "manual",
        headers: { Accept: "text/calendar, text/plain;q=0.5" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new LinkError("unreachable", HELP.unreachable);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = response.headers.get("location");
      if (!next) throw new LinkError("unreachable", HELP.unreachable);
      url = normalizeLinkUrl(new URL(next, url).toString());
      continue;
    }
    if ([401, 403, 404, 410].includes(response.status)) throw new LinkError("broken", HELP.broken);
    if (!response.ok) throw new LinkError("unreachable", HELP.unreachable);
    if (Number(response.headers.get("content-length") || 0) > MAX_BYTES) throw new LinkError("too_big", HELP.too_big);
    const text = await readLimited(response);
    if (!/^\s*BEGIN:VCALENDAR/i.test(text)) throw new LinkError("not_calendar", HELP.not_calendar);
    return text;
  }
  throw new LinkError("unreachable", HELP.unreachable);
}

async function readLimited(response) {
  if (!response.body?.getReader) {
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new LinkError("too_big", HELP.too_big);
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new LinkError("too_big", HELP.too_big);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(all);
}

// ------------------------------------------------------------ parsing

function validZone(name) {
  if (!name) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

function zoneOffset(instantMs, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instantMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

function wallToInstant(t, timeZone) {
  const guess = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
  let instant = guess - zoneOffset(guess, timeZone);
  instant = guess - zoneOffset(instant, timeZone);
  return instant;
}

const pad = (n) => String(n).padStart(2, "0");
const dateOf = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;

// An ICAL.Time as an instant: UTC, a zone defined in the feed, an IANA zone
// name the feed didn't define, or else (floating) the couple's time zone.
function toInstant(t, fallbackZone) {
  const tzid = t.zone?.tzid;
  if (tzid === "UTC" || tzid === "Z") return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
  if (tzid && tzid !== "floating") return t.toUnixTime() * 1000;
  if (validZone(t.timezone)) return wallToInstant(t, t.timezone);
  return wallToInstant(t, fallbackZone);
}

function addDaysIso(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// Expands a feed into normalised events (same shape as Google's) that
// overlap the window. window = { start, end } instants (ISO) and
// { from, to } couple-local dates (to exclusive).
export function parseFeedEvents(ICAL, text, window, link, fallbackZone) {
  let root;
  try {
    root = new ICAL.Component(ICAL.parse(text));
  } catch {
    throw new LinkError("not_calendar", HELP.not_calendar);
  }
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    try { ICAL.TimezoneService.register(tz); } catch { /* a broken zone falls back below */ }
  }
  const startMs = Date.parse(window.start);
  const endMs = Date.parse(window.end);
  const scanUntil = endMs + 31 * 86_400_000;
  const vevents = root.getAllSubcomponents("vevent");
  const overrides = vevents.filter((v) => v.hasProperty("recurrence-id"));
  const out = [];
  let scanned = 0;

  const push = (event, start, end, recurring, key) => {
    const status = String(event.component.getFirstPropertyValue("status") || "").toUpperCase();
    if (status === "CANCELLED") return;
    const transp = String(event.component.getFirstPropertyValue("transp") || "").toUpperCase();
    const klass = String(event.component.getFirstPropertyValue("class") || "").toUpperCase();
    let item;
    if (start.isDate) {
      const s = dateOf(start);
      const e = end && end.isDate && dateOf(end) > s ? dateOf(end) : addDaysIso(s, 1);
      if (!(s < window.to && e > window.from)) return;
      item = { all_day: true, start: s, end: e };
    } else {
      const s = toInstant(start, fallbackZone);
      const e = end ? Math.max(toInstant(end, fallbackZone), s) : s;
      if (!(s < endMs && (e > startMs || (e === s && s >= startMs)))) return;
      item = { all_day: false, start: new Date(s).toISOString(), end: new Date(e).toISOString() };
    }
    out.push({
      id: key,
      calendar_id: link.calendar_id,
      calendar_name: link.name,
      color: link.color || null,
      title: event.summary ? String(event.summary).slice(0, 500) : "(No title)",
      description: event.description ? String(event.description).slice(0, 2000) : null,
      location: event.location ? String(event.location).slice(0, 500) : null,
      ...item,
      time_zone: start.timezone || start.zone?.tzid || null,
      recurring,
      busy: transp !== "TRANSPARENT",
      private: klass === "PRIVATE" || klass === "CONFIDENTIAL",
      meeting_link: null,
      attendee_count: 0,
    });
  };

  for (const component of vevents) {
    if (component.hasProperty("recurrence-id")) continue;
    let event;
    try {
      event = new ICAL.Event(component);
      if (!event.startDate) continue;
      for (const o of overrides) if (o.getFirstPropertyValue("uid") === event.uid) event.relateException(o);
      if (!event.isRecurring()) {
        push(event, event.startDate, event.endDate, false, event.uid || `e${out.length}`);
        continue;
      }
      const iterator = event.iterator();
      for (let next = iterator.next(); next; next = iterator.next()) {
        if (++scanned > MAX_OCCURRENCES_SCANNED) break;
        if (!next.isDate && toInstant(next, fallbackZone) > scanUntil) break;
        if (next.isDate && dateOf(next) > addDaysIso(window.to, 31)) break;
        const details = event.getOccurrenceDetails(next);
        push(details.item, details.startDate, details.endDate, true, `${event.uid}/${next.toString()}`);
        if (out.length >= MAX_EVENTS) break;
      }
    } catch {
      continue; // one malformed event shouldn't hide the rest
    }
    if (out.length >= MAX_EVENTS) break;
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

export function feedName(ICAL, text) {
  try {
    const root = new ICAL.Component(ICAL.parse(text));
    const name = root.getFirstPropertyValue("x-wr-calname");
    return name ? String(name).slice(0, 100) : null;
  } catch {
    return null;
  }
}
