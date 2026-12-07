// Read-only Google Calendar for Baobao Universe (Edge Function logic).
//
// Privacy rules enforced here, on every request:
//   * Tokens never leave the server; they are stored AES-GCM encrypted.
//   * Scopes: calendar list (read-only) + events (read-only). Nothing else.
//   * My schedule: my selected calendars, full details (mine to see).
//   * Partner's schedule: only if the partner turned sharing on, only their
//     selected calendars with share_mode busy/details, decided from their
//     CURRENT settings each time (cache holds raw events server-side only).
//       busy    -> { kind, start, end, all_day } and nothing else
//       details -> title, time, location, description; never guests, meeting
//                  links or attachments; "private" events stay busy-only
//   * Expired access tokens are refreshed; revoked credentials are wiped.
//   * Calendar links (.ics, e.g. iPhone/iCloud) follow exactly the same
//     rules: the link is stored encrypted, the feed is read here only, and
//     each link has its own show / share choice. One share switch covers both.

import { LinkError, MAX_LINKS, fetchFeed, feedName, normalizeLinkUrl, parseFeedEvents } from "./calendar-links.mjs";

export const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const CACHE_SECONDS = 300;
const LINK_COLORS = ["#f472b6", "#60a5fa", "#34d399", "#fbbf24", "#a78bfa"];
const MAX_DAYS = 42; // a 6-week month grid

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ------------------------------------------------------------ helpers

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const b64url = (bytes) => b64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function createCipher(base64Key) {
  const raw = unb64(base64Key || "");
  if (raw.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return {
    async encrypt(text) {
      if (text == null) return null;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text));
      return `v1.${b64(iv)}.${b64(data)}`;
    },
    async decrypt(value) {
      if (!value) return null;
      const [version, iv, data] = value.split(".");
      if (version !== "v1") throw new Error("Unknown token format");
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(data));
      return new TextDecoder().decode(plain);
    },
  };
}

// Offset (ms) of a time zone at a given instant.
function zoneOffset(instantMs, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instantMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

// Midnight at the start of `isoDate` in `timeZone`, as an instant.
export function zonedMidnight(isoDate, timeZone) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let instant = guess - zoneOffset(guess, timeZone);
  instant = guess - zoneOffset(instant, timeZone);
  return new Date(instant);
}

function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function httpError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

// ------------------------------------------------------------ events

// Normalises a Google event (singleEvents=true, so recurring events arrive as
// individual instances). Returns null for things that should never show.
export function normalizeEvent(e, calendar) {
  if (!e || e.status === "cancelled") return null;
  const self = (e.attendees || []).find((a) => a.self);
  if (self?.responseStatus === "declined") return null;
  const allDay = Boolean(e.start?.date);
  return {
    id: e.id,
    calendar_id: calendar.calendar_id,
    calendar_name: calendar.summary,
    color: calendar.color || null,
    title: e.summary || "(No title)",
    description: e.description ? String(e.description).slice(0, 2000) : null,
    location: e.location || null,
    all_day: allDay,
    start: allDay ? e.start.date : new Date(e.start.dateTime).toISOString(),
    end: allDay ? e.end.date : new Date(e.end.dateTime).toISOString(),
    time_zone: e.start?.timeZone || calendar.time_zone || null,
    recurring: Boolean(e.recurringEventId),
    busy: e.transparency !== "transparent",
    private: e.visibility === "private" || e.visibility === "confidential",
    meeting_link: e.hangoutLink || null,
    attendee_count: (e.attendees || []).length,
  };
}

// What a partner may see of one calendar's events. Only whitelisted fields
// are copied, so nothing else can leak by accident.
export function shareEvents(events, shareMode) {
  if (shareMode !== "busy" && shareMode !== "details") return [];
  const out = [];
  for (const e of events) {
    if (!e.busy) continue; // "free" events don't block time
    if (shareMode === "details" && !e.private) {
      out.push({
        kind: "event", title: e.title, start: e.start, end: e.end, all_day: e.all_day,
        location: e.location, description: e.description, recurring: e.recurring,
      });
    } else {
      out.push({ kind: "busy", start: e.start, end: e.end, all_day: e.all_day });
    }
  }
  return out;
}

// Overlapping busy blocks are merged so the number of hidden events isn't revealed.
export function mergeBusy(items) {
  const busyTimed = items.filter((i) => i.kind === "busy" && !i.all_day).sort((a, b) => a.start.localeCompare(b.start));
  const busyAllDay = items.filter((i) => i.kind === "busy" && i.all_day).sort((a, b) => a.start.localeCompare(b.start));
  const merged = [];
  for (const block of busyTimed) {
    const last = merged.at(-1);
    if (last && block.start <= last.end) {
      if (block.end > last.end) last.end = block.end;
    } else merged.push({ ...block });
  }
  const mergedAllDay = [];
  for (const block of busyAllDay) {
    const last = mergedAllDay.at(-1);
    if (last && block.start <= last.end) {
      if (block.end > last.end) last.end = block.end;
    } else mergedAllDay.push({ ...block });
  }
  const events = items.filter((i) => i.kind === "event");
  const sortKey = (i) => (i.all_day ? `${i.start}T00:00:00.000Z` : i.start);
  return [...mergedAllDay, ...merged, ...events].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

// ------------------------------------------------------------ handler

export function createCalendarHandler({ rpc, authenticateUser, fetch: httpFetch, config, now = () => Date.now(), log = console }) {
  let cipherPromise;
  const cipher = () => (cipherPromise ??= createCipher(config.encryptionKey));

  async function call(name, args) {
    try {
      return await rpc(name, args);
    } catch (error) {
      if (error.code === "P0001") throw httpError(error.message === "BAD_STATE" ? 400 : 409, error.hint || error.message, error.message);
      throw error;
    }
  }

  async function googleJson(url, init = {}) {
    const response = await httpFetch(url, init);
    const body = await response.json().catch(() => ({}));
    return { status: response.status, ok: response.ok, body };
  }

  async function exchangeCode(code, verifier) {
    return googleJson(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, code_verifier: verifier, client_id: config.clientId, client_secret: config.clientSecret,
        redirect_uri: config.redirectUri, grant_type: "authorization_code",
      }).toString(),
    });
  }

  async function revokeAtGoogle(token) {
    if (!token) return;
    try {
      await httpFetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
    } catch (error) {
      log.error("google revoke failed", error?.message);
    }
  }

  // A valid access token for this person, refreshing it if needed. Returns
  // null (and wipes the credentials) if Google no longer accepts them.
  async function accessToken(userId, connection, force = false) {
    const c = await cipher();
    if (connection.status !== "active") return null;
    const expires = connection.access_token_expires_at ? Date.parse(connection.access_token_expires_at) : 0;
    if (!force && connection.access_token_enc && expires - now() > 60_000) {
      return c.decrypt(connection.access_token_enc);
    }
    const refresh = await c.decrypt(connection.refresh_token_enc);
    if (!refresh) {
      await call("gcal_mark_revoked", { p_user_id: userId });
      return null;
    }
    const result = await googleJson(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret, refresh_token: refresh, grant_type: "refresh_token",
      }).toString(),
    });
    if (!result.ok) {
      if (result.body?.error === "invalid_grant" || result.status === 400 || result.status === 401) {
        await call("gcal_mark_revoked", { p_user_id: userId });
        connection.status = "needs_reconnect";
        return null;
      }
      throw httpError(502, "Google Calendar is not responding. Try again soon.");
    }
    const expiresAt = new Date(now() + (result.body.expires_in || 3600) * 1000).toISOString();
    await call("gcal_update_tokens", {
      p_user_id: userId, p_access_enc: await c.encrypt(result.body.access_token), p_expires_at: expiresAt,
      p_refresh_enc: result.body.refresh_token ? await c.encrypt(result.body.refresh_token) : null,
    });
    connection.access_token_expires_at = expiresAt;
    return result.body.access_token;
  }

  // GET a Calendar API URL as this person; refreshes once on 401.
  async function api(userId, connection, url) {
    let token = await accessToken(userId, connection);
    if (!token) return null;
    let result = await googleJson(url, { headers: { Authorization: `Bearer ${token}` } });
    if (result.status === 401) {
      token = await accessToken(userId, connection, true);
      if (!token) return null;
      result = await googleJson(url, { headers: { Authorization: `Bearer ${token}` } });
    }
    if (result.status === 401 || result.status === 403) {
      if (result.status === 401) await call("gcal_mark_revoked", { p_user_id: userId });
      return null;
    }
    if (!result.ok) throw httpError(502, "Google Calendar is not responding. Try again soon.");
    return result.body;
  }

  async function fetchCalendarList(token) {
    const result = await googleJson(`${API}/users/me/calendarList?maxResults=250&fields=items(id,summary,summaryOverride,backgroundColor,timeZone,primary,accessRole)`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (!result.ok) {
      // Google's own reason (e.g. accessNotConfigured when the Calendar API
      // isn't enabled for the OAuth client's project). No tokens or data.
      const reason = result.body?.error?.errors?.[0]?.reason || result.body?.error?.status || "unknown";
      log.error("google calendarList failed", result.status, reason, String(result.body?.error?.message || "").slice(0, 300));
      throw httpError(502, "Could not read your calendar list from Google.", reason);
    }
    return (result.body.items || []).map((c) => ({
      id: c.id, summary: c.summaryOverride || c.summary, color: c.backgroundColor || null,
      time_zone: c.timeZone || null, primary: Boolean(c.primary), access_role: c.accessRole || null,
    }));
  }

  // Raw (normalised) events of one calendar for a window, via the 5-minute cache.
  async function calendarEvents(userId, connection, calendar, window) {
    const cached = await call("gcal_cache_get", {
      p_user_id: userId, p_calendar_id: calendar.calendar_id, p_start: window.start, p_end: window.end, p_max_age_seconds: CACHE_SECONDS,
    });
    if (cached) return cached;
    const events = [];
    let pageToken = "";
    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({
        singleEvents: "true", orderBy: "startTime", timeMin: window.start, timeMax: window.end, maxResults: "250",
        fields: "nextPageToken,items(id,status,summary,description,location,start,end,recurringEventId,transparency,visibility,hangoutLink,attendees(self,responseStatus))",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const body = await api(userId, connection, `${API}/calendars/${encodeURIComponent(calendar.calendar_id)}/events?${params}`);
      if (!body) return null;
      for (const item of body.items || []) {
        const normalized = normalizeEvent(item, calendar);
        if (normalized) events.push(normalized);
      }
      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }
    await call("gcal_cache_put", {
      p_user_id: userId, p_calendar_id: calendar.calendar_id, p_start: window.start, p_end: window.end, p_events: events,
    });
    return events;
  }

  function windowFor(body, timeZone, today) {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(body.from || "") ? body.from : today;
    const days = Math.min(MAX_DAYS, Math.max(1, Number(body.days) || 7));
    return {
      from, days, to: addDays(from, days),
      start: zonedMidnight(from, timeZone).toISOString(),
      end: zonedMidnight(addDays(from, days), timeZone).toISOString(),
    };
  }

  // ---------------------------------------------------------- calendar links

  // Normalised events of one link for a window, via the 5-minute cache.
  // Returns null if the feed can't be read right now (a link that is gone
  // is marked "broken" so the owner sees it in their settings).
  async function linkEvents(userId, link, window, timeZone) {
    const cached = await call("cal_link_cache_get", {
      p_user_id: userId, p_link_id: link.link_id, p_start: window.start, p_end: window.end, p_max_age_seconds: CACHE_SECONDS,
    });
    if (cached) return cached;
    if (!config.ical) return null;
    let events;
    try {
      const url = await (await cipher()).decrypt(link.url_enc);
      const text = await fetchFeed(httpFetch, url);
      events = parseFeedEvents(config.ical, text, window, { calendar_id: `link:${link.link_id}`, name: link.name, color: link.color }, timeZone);
    } catch (error) {
      if (error instanceof LinkError && error.code === "broken" && link.status !== "broken") {
        await call("cal_link_set_status", { p_user_id: userId, p_link_id: link.link_id, p_status: "broken" });
        link.status = "broken";
      } else if (!(error instanceof LinkError)) {
        log.error("calendar link failed", error?.message);
      }
      return null;
    }
    if (link.status === "broken") {
      await call("cal_link_set_status", { p_user_id: userId, p_link_id: link.link_id, p_status: "active" });
      link.status = "active";
    }
    await call("cal_link_cache_put", { p_user_id: userId, p_link_id: link.link_id, p_start: window.start, p_end: window.end, p_events: events });
    return events;
  }

  // What `ownerId` shares with their partner, computed from current settings.
  async function sharedView(ownerId) {
    const connection = await call("gcal_get", { p_user_id: ownerId });
    const sources = await call("cal_sources", { p_user_id: ownerId });
    const links = sources.links.filter((l) => l.status === "active");
    if (!connection && !sources.links.length) return { state: "not_connected", items: [] };
    if (!sources.share_with_partner) return { state: "not_sharing", items: [] };
    const google = connection?.status === "active" ? connection : null;
    if (!google && !links.length) return { state: "unavailable", items: [] };
    return { state: "sharing", connection: google, links };
  }

  async function sharedItems(ownerId, view, window, timeZone) {
    const items = [];
    let googleFailed = false;
    if (view.connection) {
      for (const calendar of view.connection.calendars) {
        if (!calendar.selected || calendar.share_mode === "none") continue;
        const events = await calendarEvents(ownerId, view.connection, calendar, window);
        if (events === null) { googleFailed = true; items.length = 0; break; }
        items.push(...shareEvents(events, calendar.share_mode));
      }
    }
    let linksRead = 0;
    for (const link of view.links) {
      if (!link.selected || link.share_mode === "none") continue;
      const events = await linkEvents(ownerId, link, window, timeZone);
      if (events === null) continue;
      linksRead++;
      items.push(...shareEvents(events, link.share_mode));
    }
    if (googleFailed && !linksRead) return { state: "unavailable", items: [] };
    return { state: "sharing", items: mergeBusy(items) };
  }

  function publicStatus(connection, context, sources) {
    const links = (sources?.links || []).map(({ link_id, name, color, selected, share_mode, status }) =>
      ({ link_id, name, color, selected, share_mode, status }));
    const shared = { share_with_partner: Boolean(sources?.share_with_partner), partner_name: context?.partner_name ?? null, links };
    if (!connection) return { connected: false, ...shared };
    return {
      connected: true,
      status: connection.status,
      google_account: connection.google_account,
      ...shared,
      calendars: connection.calendars.map(({ calendar_id, summary, color, is_primary, selected, share_mode, time_zone }) =>
        ({ calendar_id, summary, color, is_primary, selected, share_mode, time_zone })),
    };
  }

  async function myStatus(userId, context) {
    return publicStatus(await call("gcal_get", { p_user_id: userId }), context, await call("cal_sources", { p_user_id: userId }));
  }

  function json(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  function redirect(fragment) {
    return new Response(null, { status: 302, headers: { Location: `${config.appUrl}#${fragment}`, "Cache-Control": "no-store" } });
  }

  async function oauthCallback(url) {
    const state = url.searchParams.get("state");
    if (url.searchParams.get("error")) {
      return redirect(`calendar=error&reason=${encodeURIComponent(url.searchParams.get("error"))}`);
    }
    let consumed;
    try {
      consumed = await call("gcal_state_consume", { p_state: state });
    } catch {
      return redirect("calendar=error&reason=expired");
    }
    const token = await exchangeCode(url.searchParams.get("code") || "", consumed.code_verifier);
    if (!token.ok) {
      log.error("google token exchange failed", token.status, token.body?.error || "unknown", String(token.body?.error_description || "").slice(0, 300));
      return redirect("calendar=error&reason=exchange");
    }
    const granted = String(token.body.scope || "").split(/\s+/);
    if (!SCOPES.every((s) => granted.includes(s))) {
      // Google lets people untick scopes; without both we cannot work.
      await revokeAtGoogle(token.body.refresh_token || token.body.access_token);
      return redirect("calendar=error&reason=scopes");
    }
    let calendars;
    try {
      calendars = await fetchCalendarList(token.body.access_token);
    } catch (error) {
      // Nothing is stored; hand the grant back so a retry starts clean.
      await revokeAtGoogle(token.body.refresh_token || token.body.access_token);
      const disabled = ["accessNotConfigured", "SERVICE_DISABLED", "PERMISSION_DENIED"].includes(error.code);
      return redirect(`calendar=error&reason=${disabled ? "api_disabled" : "list"}`);
    }
    const primary = calendars.find((c) => c.primary);
    const c = await cipher();
    await call("gcal_save_connection", {
      p_user_id: consumed.user_id,
      p_account: primary?.id || null,
      p_scopes: granted.filter((s) => s.startsWith("https://www.googleapis.com/auth/calendar")),
      p_access_enc: await c.encrypt(token.body.access_token),
      p_expires_at: new Date(now() + (token.body.expires_in || 3600) * 1000).toISOString(),
      p_refresh_enc: token.body.refresh_token ? await c.encrypt(token.body.refresh_token) : null,
      p_calendars: calendars,
    });
    return redirect("calendar=connected");
  }

  async function handle(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
      if (request.method === "GET" && url.pathname.endsWith("/callback")) return await oauthCallback(url);
      if (request.method !== "POST") return json({ error: "Use POST." }, 405);

      const auth = request.headers.get("authorization") || "";
      const userId = auth.startsWith("Bearer ") ? await authenticateUser(auth.slice(7)) : null;
      if (!userId) throw httpError(401, "Please sign in again.");
      const body = await request.json().catch(() => ({}));
      const context = await call("gcal_context", { p_user_id: userId });
      if (!context) throw httpError(409, "Join a couple space first.");
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: context.timezone }).format(new Date(now()));

      switch (body.op) {
        case "status":
          return json(await myStatus(userId, context));

        case "connect_start": {
          const state = randomToken(32);
          const verifier = randomToken(48);
          await call("gcal_state_create", { p_user_id: userId, p_state: state, p_code_verifier: verifier });
          const challenge = b64url(await sha256(verifier));
          const params = new URLSearchParams({
            client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code",
            scope: SCOPES.join(" "), access_type: "offline", prompt: "consent", include_granted_scopes: "false",
            state, code_challenge: challenge, code_challenge_method: "S256",
          });
          return json({ url: `${AUTH_URL}?${params}` });
        }

        case "update": {
          const calendars = Array.isArray(body.calendars) ? body.calendars.slice(0, 250).map((c) => ({
            calendar_id: String(c.calendar_id), selected: typeof c.selected === "boolean" ? c.selected : null,
            share_mode: ["none", "busy", "details"].includes(c.share_mode) ? c.share_mode : null,
          })) : [];
          const links = Array.isArray(body.links) ? body.links.slice(0, MAX_LINKS).map((l) => ({
            link_id: String(l.link_id), selected: typeof l.selected === "boolean" ? l.selected : null,
            share_mode: ["none", "busy", "details"].includes(l.share_mode) ? l.share_mode : null,
          })) : [];
          if (calendars.length) await call("gcal_update_settings", { p_user_id: userId, p_share: null, p_calendars: calendars });
          if (links.length) await call("cal_link_update", { p_user_id: userId, p_links: links });
          if (typeof body.share_with_partner === "boolean") {
            await call("cal_set_share", { p_user_id: userId, p_share: body.share_with_partner });
          }
          return json(await myStatus(userId, context));
        }

        case "link_add": {
          if (!config.ical) throw httpError(501, "Calendar links aren't available yet.");
          const url = normalizeLinkUrl(body.url);
          const text = await fetchFeed(httpFetch, url);
          const sources = await call("cal_sources", { p_user_id: userId });
          // Parse once now, so a broken feed is refused instead of saved.
          parseFeedEvents(config.ical, text, windowFor({}, context.timezone, today), { calendar_id: "check", name: "check" }, context.timezone);
          const name = String(body.name || "").trim().slice(0, 100) || feedName(config.ical, text) || "iPhone calendar";
          await call("cal_link_add", {
            p_user_id: userId, p_name: name, p_url_enc: await (await cipher()).encrypt(url),
            p_url_hash: hex(await sha256(url)), p_color: LINK_COLORS[sources.links.length % LINK_COLORS.length],
          });
          return json(await myStatus(userId, context));
        }

        case "link_remove": {
          if (!/^[0-9a-f-]{36}$/i.test(String(body.link_id || ""))) throw httpError(400, "Unknown calendar link.");
          await call("cal_link_remove", { p_user_id: userId, p_link_id: body.link_id });
          return json(await myStatus(userId, context));
        }

        case "events": {
          const window = windowFor(body, context.timezone, today);
          const mine = await call("gcal_get", { p_user_id: userId });
          const sources = await call("cal_sources", { p_user_id: userId });
          const result = {
            window: { from: window.from, days: window.days, timezone: context.timezone, start: window.start, end: window.end },
            mine: { state: "not_connected", items: [] },
          };
          const items = [];
          let googleBroken = false;
          if (mine && mine.status === "active") {
            for (const calendar of mine.calendars.filter((c) => c.selected)) {
              const events = await calendarEvents(userId, mine, calendar, window);
              if (events === null) { googleBroken = true; items.length = 0; break; }
              items.push(...events);
            }
          } else if (mine) {
            googleBroken = true;
          }
          const linkProblems = [];
          for (const link of sources.links.filter((l) => l.selected)) {
            const events = await linkEvents(userId, link, window, context.timezone);
            if (events === null) linkProblems.push(link.name);
            else items.push(...events);
          }
          if (mine || sources.links.length) {
            const sortKey = (i) => (i.all_day ? `${i.start}T00:00:00.000Z` : i.start);
            result.mine = googleBroken && !sources.links.length
              ? { state: "needs_reconnect", items: [] }
              : { state: "connected", items: items.sort((a, b) => sortKey(a).localeCompare(sortKey(b))) };
            if (googleBroken && sources.links.length) result.mine.google_needs_reconnect = true;
            if (linkProblems.length) result.mine.link_problems = linkProblems;
          }
          if (context.partner_id) {
            const view = await sharedView(context.partner_id);
            const partner = view.state === "sharing" ? await sharedItems(context.partner_id, view, window, context.timezone) : view;
            result.partner = { name: context.partner_name, ...partner };
          } else {
            result.partner = { name: null, state: "no_partner", items: [] };
          }
          return json(result);
        }

        case "preview": {
          // Exactly what my partner would receive right now.
          const window = windowFor(body, context.timezone, today);
          const view = await sharedView(userId);
          const preview = view.state === "sharing" ? await sharedItems(userId, view, window, context.timezone) : view;
          return json({ window: { from: window.from, days: window.days, timezone: context.timezone }, preview });
        }

        case "disconnect": {
          const removed = await call("gcal_disconnect", { p_user_id: userId });
          const c = await cipher();
          const tokenToRevoke = await c.decrypt(removed.refresh_token_enc).catch(() => null)
            || await c.decrypt(removed.access_token_enc).catch(() => null);
          await revokeAtGoogle(tokenToRevoke);
          return json({ connected: false });
        }

        default:
          throw httpError(400, "Unknown operation.");
      }
    } catch (error) {
      if (error instanceof LinkError) return json({ error: error.message, code: error.code }, 400);
      if (error.status) return json({ error: error.message, code: error.code }, error.status);
      log.error("google-calendar failed", error?.message);
      return json({ error: "Something went wrong with Google Calendar." }, 500);
    }
  }

  return handle;
}
