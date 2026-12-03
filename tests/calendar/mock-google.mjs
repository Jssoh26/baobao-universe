// A small, strict stand-in for Google's OAuth and Calendar API, used by the
// tests in place of the real thing. It checks PKCE, client credentials,
// scopes and bearer tokens, expands recurring events only when asked with
// singleEvents=true, and can expire or revoke tokens on demand.
import crypto from "node:crypto";

const sha256url = (text) => crypto.createHash("sha256").update(text).digest("base64url");
const rnd = (p) => `${p}-${crypto.randomBytes(9).toString("hex")}`;

export function createMockGoogle({ clientId = "test-client", clientSecret = "test-secret", redirectUri }) {
  const accounts = new Map();   // email -> { calendars: [{ id, summary, primary, timeZone, events: [] }] }
  const codes = new Map();      // code -> { email, challenge, scope }
  const access = new Map();     // access token -> { email, expires, scope }
  const refresh = new Map();    // refresh token -> { email, scope }
  const calls = [];

  function addAccount(email, calendars) {
    accounts.set(email, { calendars });
  }

  // What the consent screen would do: the user approves (optionally unticking scopes).
  function consent(authUrl, email, { dropScope } = {}) {
    const url = new URL(authUrl);
    const p = url.searchParams;
    if (p.get("client_id") !== clientId || p.get("redirect_uri") !== redirectUri) throw new Error("bad client or redirect");
    if (p.get("code_challenge_method") !== "S256" || !p.get("code_challenge")) throw new Error("PKCE required");
    const scope = p.get("scope").split(" ").filter((s) => s !== dropScope).join(" ");
    const code = rnd("code");
    codes.set(code, { email, challenge: p.get("code_challenge"), scope, offline: p.get("access_type") === "offline" });
    return `${redirectUri}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(p.get("state"))}&scope=${encodeURIComponent(scope)}`;
  }

  function issue(email, scope, withRefresh) {
    const token = rnd("access");
    access.set(token, { email, scope, expires: Date.now() + 3600e3 });
    const body = { access_token: token, expires_in: 3600, token_type: "Bearer", scope };
    if (withRefresh) {
      const r = rnd("refresh");
      refresh.set(r, { email, scope });
      body.refresh_token = r;
    }
    return body;
  }

  function expandInstances(event, timeMin, timeMax) {
    if (!event.recurrence) return [event];
    const rule = Object.fromEntries(event.recurrence[0].replace("RRULE:", "").split(";").map((kv) => kv.split("=")));
    const step = rule.FREQ === "DAILY" ? 1 : rule.FREQ === "WEEKLY" ? 7 : null;
    if (!step) throw new Error("mock supports DAILY/WEEKLY only");
    const out = [];
    const allDay = Boolean(event.start.date);
    for (let i = 0; i < Number(rule.COUNT || 10); i++) {
      const shift = (iso) => {
        const d = new Date(allDay ? `${iso}T00:00:00Z` : iso);
        d.setUTCDate(d.getUTCDate() + i * step);
        return allDay ? d.toISOString().slice(0, 10) : d.toISOString();
      };
      const start = allDay ? { date: shift(event.start.date) } : { dateTime: shift(event.start.dateTime), timeZone: event.start.timeZone };
      const end = allDay ? { date: shift(event.end.date) } : { dateTime: shift(event.end.dateTime), timeZone: event.end.timeZone };
      const instanceId = `${event.id}_${(start.date || start.dateTime).replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
      if ((event.cancelledInstances || []).includes(i)) {
        out.push({ id: instanceId, status: "cancelled", recurringEventId: event.id, start, end });
        continue;
      }
      const { recurrence, cancelledInstances, ...rest } = event;
      out.push({ ...rest, id: instanceId, recurringEventId: event.id, start, end });
    }
    return out;
  }

  const overlaps = (e, min, max) => {
    const s = e.start.date ? Date.parse(`${e.start.date}T00:00:00Z`) - 14 * 3600e3 : Date.parse(e.start.dateTime);
    const en = e.end.date ? Date.parse(`${e.end.date}T00:00:00Z`) + 14 * 3600e3 : Date.parse(e.end.dateTime);
    return s < max && en > min;
  };

  function json(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }

  async function fetchImpl(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : input.url);
    calls.push({ method: init.method || "GET", url: url.toString() });

    if (url.href.startsWith("https://oauth2.googleapis.com/token")) {
      const p = new URLSearchParams(init.body);
      if (p.get("client_id") !== clientId || p.get("client_secret") !== clientSecret) return json({ error: "invalid_client" }, 401);
      if (p.get("grant_type") === "authorization_code") {
        const entry = codes.get(p.get("code"));
        codes.delete(p.get("code"));
        if (!entry || sha256url(p.get("code_verifier") || "") !== entry.challenge || p.get("redirect_uri") !== redirectUri) {
          return json({ error: "invalid_grant" }, 400);
        }
        return json(issue(entry.email, entry.scope, entry.offline));
      }
      if (p.get("grant_type") === "refresh_token") {
        const entry = refresh.get(p.get("refresh_token"));
        if (!entry) return json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
        return json(issue(entry.email, entry.scope, false));
      }
      return json({ error: "unsupported_grant_type" }, 400);
    }

    if (url.href.startsWith("https://oauth2.googleapis.com/revoke")) {
      const token = url.searchParams.get("token");
      const r = refresh.get(token);
      if (r) for (const [a, v] of access) if (v.email === r.email) access.delete(a);
      refresh.delete(token);
      access.delete(token);
      return json({});
    }

    if (url.href.startsWith("https://www.googleapis.com/calendar/v3/")) {
      const bearer = (init.headers?.Authorization || init.headers?.authorization || "").replace("Bearer ", "");
      const grant = access.get(bearer);
      if (!grant || grant.expires < Date.now()) return json({ error: { code: 401, message: "Invalid Credentials" } }, 401);
      const account = accounts.get(grant.email);
      if (url.pathname.endsWith("/users/me/calendarList")) {
        if (!grant.scope.includes("calendar.calendarlist.readonly")) return json({ error: { code: 403 } }, 403);
        return json({ items: account.calendars.map((c) => ({ id: c.id, summary: c.summary, primary: c.primary, timeZone: c.timeZone, accessRole: c.primary ? "owner" : "reader", backgroundColor: c.color || "#9fe1e7" })) });
      }
      const match = url.pathname.match(/\/calendars\/([^/]+)\/events$/);
      if (match) {
        if (!grant.scope.includes("calendar.events.readonly")) return json({ error: { code: 403 } }, 403);
        const calendar = account.calendars.find((c) => c.id === decodeURIComponent(match[1]));
        if (!calendar) return json({ error: { code: 404 } }, 404);
        const min = Date.parse(url.searchParams.get("timeMin"));
        const max = Date.parse(url.searchParams.get("timeMax"));
        const single = url.searchParams.get("singleEvents") === "true";
        const items = calendar.events
          .flatMap((e) => (single ? expandInstances(e, min, max) : [e]))
          .filter((e) => overlaps(e, min, max));
        return json({ items });
      }
    }
    return json({ error: "not found in mock" }, 404);
  }

  return {
    fetch: fetchImpl, calls, addAccount, consent, clientId, clientSecret,
    expireAccessTokens() { for (const v of access.values()) v.expires = 0; },
    revokeAll(email) {
      for (const [k, v] of refresh) if (v.email === email) refresh.delete(k);
      for (const [k, v] of access) if (v.email === email) access.delete(k);
    },
    apiCalls: () => calls.filter((c) => c.url.includes("/calendar/v3/calendars/")).length,
  };
}
