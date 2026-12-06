// A stand-in for published calendar links (.ics): iCloud-style hosts serve
// whatever feed the test registers; everything else goes to `fallback`.
export function createMockFeeds(fallback) {
  const feeds = new Map();
  const redirects = new Map();
  const calls = [];
  const isFeedHost = (url) => /(^|\.)icloud\.com$|^evil\.example$|^calendar\.google\.com$/.test(new URL(url).hostname);
  return {
    calls,
    add(url, text) { feeds.set(url, text); },
    remove(url) { feeds.delete(url); },
    redirect(from, to) { redirects.set(from, to); },
    async fetch(input, init) {
      const url = String(input);
      if (!isFeedHost(url)) return fallback(input, init);
      calls.push(url);
      if (redirects.has(url)) return new Response(null, { status: 302, headers: { location: redirects.get(url) } });
      if (!feeds.has(url)) return new Response("Not found", { status: 404 });
      return new Response(feeds.get(url), { status: 200, headers: { "content-type": "text/calendar" } });
    },
  };
}

// An iCloud-style feed (Singapore), Monday 7 December 2026 onwards.
export const SAMPLE_FEED = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Apple Inc.//iPhone OS 18//EN
X-WR-CALNAME:Home
BEGIN:VTIMEZONE
TZID:Asia/Singapore
BEGIN:STANDARD
DTSTART:19820101T000000
TZOFFSETFROM:+0730
TZOFFSETTO:+0800
TZNAME:SGT
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:pilates@x
DTSTART;TZID=Asia/Singapore:20261207T070000
DTEND;TZID=Asia/Singapore:20261207T080000
RRULE:FREQ=WEEKLY
SUMMARY:Pilates
LOCATION:Studio
END:VEVENT
BEGIN:VEVENT
UID:standup@x
DTSTART;TZID=Asia/Singapore:20261207T093000
DTEND;TZID=Asia/Singapore:20261207T100000
RRULE:FREQ=DAILY;COUNT=5
EXDATE;TZID=Asia/Singapore:20261209T093000
SUMMARY:Standup
END:VEVENT
BEGIN:VEVENT
UID:standup@x
RECURRENCE-ID;TZID=Asia/Singapore:20261210T093000
DTSTART;TZID=Asia/Singapore:20261210T150000
DTEND;TZID=Asia/Singapore:20261210T160000
SUMMARY:Standup (moved)
END:VEVENT
BEGIN:VEVENT
UID:dinner@x
DTSTART:20261210T110000Z
DTEND:20261210T130000Z
SUMMARY:Dinner with Jun
LOCATION:Orchard
DESCRIPTION:Bring gift
END:VEVENT
BEGIN:VEVENT
UID:dentist@x
DTSTART;TZID=Asia/Singapore:20261209T160000
DTEND;TZID=Asia/Singapore:20261209T170000
SUMMARY:Dentist
LOCATION:Clinic
CLASS:PRIVATE
END:VEVENT
BEGIN:VEVENT
UID:free@x
DTSTART;TZID=Asia/Singapore:20261208T190000
DTEND;TZID=Asia/Singapore:20261208T200000
SUMMARY:Optional run
TRANSP:TRANSPARENT
END:VEVENT
BEGIN:VEVENT
UID:family@x
DTSTART;VALUE=DATE:20261212
DTEND;VALUE=DATE:20261214
SUMMARY:Family day
END:VEVENT
BEGIN:VEVENT
UID:ny@x
DTSTART;TZID=America/New_York:20261209T090000
DTEND;TZID=America/New_York:20261209T100000
SUMMARY:Overseas call
END:VEVENT
BEGIN:VEVENT
UID:floating@x
DTSTART:20261213T080000
DTEND:20261213T100000
SUMMARY:Sleep in
END:VEVENT
BEGIN:VEVENT
UID:cancelled@x
DTSTART;TZID=Asia/Singapore:20261211T120000
DTEND;TZID=Asia/Singapore:20261211T130000
SUMMARY:Cancelled thing
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:old@x
DTSTART;TZID=Asia/Singapore:20251201T120000
DTEND;TZID=Asia/Singapore:20251201T130000
SUMMARY:Last year
END:VEVENT
END:VCALENDAR
`.replace(/\n/g, "\r\n");
