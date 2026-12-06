# Phase 5: read-only Google Calendar (and iPhone calendar links)

Built and tested locally against a mock Google. Live Supabase and Google were not touched, and no Google credentials were used.

## What it does

- **📅 Calendar** page with **My schedule** and **{Partner}'s schedule** tabs, showing a week as a phone-friendly agenda (‹ Today ›).
  - Times show in the device's time zone, with a note when it differs from the couple's.
  - All-day events keep their dates in every time zone and cover each day they span.
  - Recurring events show "↻ repeats".
- **Connect:** each partner connects their own Google account. Google's consent screen comes back to the app.
- **Showing calendars:** choose which calendars appear in My schedule. The main calendar is shown by default; others are off.
- **Sharing:** **off until you turn it on.** Then each shown calendar defaults to **Busy times only**; per calendar you can switch it to **Event details** or to "**{Partner} sees nothing**".
- **Preview:** "👀 Preview what {Partner} sees" shows exactly the response your partner's page would receive.
- **Disconnect:** revokes access at Google, deletes tokens, calendars and cached events, and ends your partner's view at once.
- **Expired or revoked credentials:**
  - An expired access token is refreshed automatically.
  - If Google rejects the credentials (for example, access removed in your Google account), they're wiped and the page asks you to reconnect. Your settings are kept.
  - Meanwhile your partner sees "needs reconnecting", with no data.

## iPhone and other calendars (calendar links)

For calendars that aren't in Google, such as an iCloud calendar on iPhone, or Outlook, the Calendar page has **📱 iPhone or another calendar**:

- **Getting the link on iPhone:** Calendar app → **Calendars** → ⓘ next to the calendar → turn on **Public Calendar** → **Share Link…** → **Copy**. Paste it on the Calendar page. Repeat for each calendar, up to 5.
- **Rules:** a link follows the same rules as a Google calendar. It has its own **show** tick and **what my partner sees** choice, and the one **Share with {Partner}** switch covers Google and links together.
- **Trade-off:** iCloud's "Public Calendar" link can be read by anyone who has the exact link. It isn't listed or searchable anywhere. Baobao Universe never shows the link again, not even to its owner. Turning **Public Calendar** off on the iPhone stops the link everywhere at once.
- **Server side:**
  - The link is stored AES-GCM encrypted, like Google tokens.
  - Only `https`/`webcal` links on iCloud, Google or Outlook calendar hosts are accepted, including after redirects, so the function can't be pointed at anything else.
  - Feeds are capped at 5 MB, and parsed with ical.js: repeats, exceptions and moved instances, all-day events, and time zones with or without definitions in the feed.
  - Results are cached for 5 minutes, only while the calendar is shown.
- **When a link stops working:** if Public Calendar is turned off, the calendar is marked "link stopped working" in the owner's settings, and the partner sees nothing from it. If the link starts working again, it recovers by itself.
- **Turning sharing back off:** removing the last calendar (Google or link) turns sharing off, so connecting again later starts private.

## Free together

The **🫶 Free together** tab lists, per day, the times when **both** of you are free:
- between the hours you choose (default 8 am to 11 pm)
- and for at least the length you choose (30 minutes to 3 hours)

It also shows the week's total and highlights the longest time.

- It needs both partners to share, but **busy times only** is enough: it uses your own busy events and the busy blocks your partner already shares. It shows only free times, never what fills the rest.
- Events marked **Free** don't block time. An all-day busy event blocks the whole day.
- It's worked out in the browser, in this device's time zone. Times the server didn't read for this week never count as free. The chosen hours are remembered on the device.

## How privacy is enforced (server-side)

| Rule | Where |
| --- | --- |
| Tokens never reach the browser. They're AES-256-GCM encrypted at rest with `TOKEN_ENCRYPTION_KEY`, in tables with **no** access for signed-in users or visitors (not even the owner) | `20261207090000_google_calendar.sql`, `_shared/google-calendar.mjs` |
| Minimum scopes: `calendar.calendarlist.readonly` and `calendar.events.readonly` (no write, settings, ACL, free/busy-of-others or profile scopes). If someone unticks either on Google's screen, nothing is stored and the grant is revoked | `SCOPES`, `oauthCallback` |
| OAuth uses PKCE (S256) plus a random state that is stored hashed, works once and expires in 10 minutes | `gcal_state_create` / `gcal_state_consume` |
| The partner view is computed **per request from the owner's current settings**. There's no partner-side cache and no stored "shared" copy | `sharedView`, `sharedItems` |
| **Busy only** responses are built from an allowlist: `{ kind: "busy", start, end, all_day }`. Overlapping blocks are merged so the number of events isn't revealed. Free (transparent) and declined events don't count as busy | `shareEvents`, `mergeBusy` |
| **Event details** adds only title, location and description. Guests, meeting links, conference data and attachments are never sent. Events marked private or confidential in Google stay busy-only | `shareEvents` |
| The cache (5 minutes) holds the owner's raw events server-side only. It's only read through the sharing rules, never cached for a hidden calendar, and deleted on hide, revoke and disconnect | `gcal_cache_*`, `gcal_update_settings`, `gcal_mark_revoked`, `gcal_disconnect` |
| The API takes no user ids: you always get your own data and your own partner's. A second couple can never be addressed | `handle` |
| Responses are `Cache-Control: no-store`, and the page refetches every time it opens | handler, `calendar.js` |

## Files

- **`supabase/migrations/20261207090000_google_calendar.sql`:** connections, calendars, OAuth states and the cache, with server-only functions.
- **`supabase/functions/_shared/google-calendar.mjs`** and **`supabase/functions/google-calendar/`:** the Edge Function (type-checked with Deno).
- **`calendar.js`, `index.html`, `style.css`, `script.js`, `app.js`:** the Calendar page.
- **`supabase/tests/50_phase5_calendar.test.sql`:** 26 assertions.
- **Calendar links:** `supabase/migrations/20261209090000_calendar_links.sql` (`calendar_settings`, `calendar_links`, `calendar_link_cache`, server-only) and `supabase/functions/_shared/calendar-links.mjs`. Tested in `tests/calendar/links.test.mjs`. The browser test (`tests/web/phase5-calendar.mjs`) covers adding a link and Free together.
- **`tests/calendar/mock-google.mjs`, `tests/calendar/calendar.test.mjs`:** 10 tests.
- **`tests/web/phase5-calendar.mjs`:** the browser test.
- **`tests/telegram/harness.mjs`:** now matches arguments to the database functions' declared types, the same way PostgREST does.

## Checks run

- **`npm run test:db`:** 26 new assertions. They cover: no client access to tokens, events or states; single-use, expiring OAuth state; hidden calendars never cached; cache wiped on hide, revoke and disconnect; settings kept on reconnect.
- **`npm run test:calendar`:** 10 tests against the real handler and database with a strict mock Google. They cover:
  - **OAuth:** exact scopes, offline access, PKCE, forged and replayed state, encrypted tokens, unticked scope refused.
  - **Events:** recurring events expanded with `singleEvents=true` and a cancelled instance removed; all-day dates; a New York calendar inside a Singapore couple; declined and free events; window boundaries at couple-local midnight (including a DST date).
  - **Sharing:** off by default; busy-only leaks none of 21 sensitive strings; overlaps merged; details only for the chosen calendar; private events stay busy; preview identical to the partner's view.
  - **Cache and changes:** the cache is reused, yet sharing-off, "sees nothing" and hiding take effect at once.
  - **Credentials:** a 401 triggers refresh, an expired token triggers refresh, a revoked one wipes everything and needs a reconnect; disconnect revokes at Google and removes everything.
  - **Isolation:** two couples isolated even when the request includes another couple's user ids.
- **`npm run test:calendar-web`:** Alice on desktop in Singapore, Bob on a phone in New York, Carl in another couple. It runs:
  - the Google consent round trip
  - My schedule: recurring, a cancelled instance, all-day
  - Bob not connected
  - not shared, then busy-only preview and partner view with nothing extra even in the page's data, rendered in New York time
  - details with private events busy
  - sharing off, then disconnect
  - Carl isolated
  - no sideways scrolling on the phone
- **Earlier suites re-run and passing:** extension, Telegram, pets, all browser tests, DB phases 1–4.

## Google OAuth setup

Do this when you're ready for staging. The values go into Supabase secrets, never into git or the chat.

1. **Google Cloud project:** at [console.cloud.google.com](https://console.cloud.google.com), create a project (e.g. *Baobao Universe*).
2. **Enable the API:** APIs & Services → Library → **Google Calendar API** → Enable.
3. **Consent screen:** Google Auth Platform → Branding / OAuth consent screen.
   - User type **External**, app name *Baobao Universe*, your support email.
   - Authorised domains: leave empty while in **Testing**. Publishing later needs domains you can verify, such as a custom domain for the site and for Supabase.
   - **Data access (scopes):** add exactly:
     - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
     - `https://www.googleapis.com/auth/calendar.events.readonly`
   - **Audience:** leave **Testing** and add both of your Gmail addresses as **test users**. Unverified apps in Testing work for up to 100 listed users. Their refresh tokens expire after 7 days, so expect a "Reconnect" prompt weekly until the app is published.
4. **Client:** Clients → Create client → **Web application**.
   - **Authorised redirect URI:** `https://<project-ref>.supabase.co/functions/v1/google-calendar/callback`
   - No JavaScript origins are needed: the browser never talks to Google directly.
5. **Secrets:** add to `supabase/functions/.env` (git-ignored):
   ```
   GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…
   GOOGLE_REDIRECT_URI=https://<project-ref>.supabase.co/functions/v1/google-calendar/callback
   TOKEN_ENCRYPTION_KEY=<output of: openssl rand -base64 32>
   APP_BASE_URL=https://jssoh26.github.io/baobao-universe/
   ```
   Then upload them:
   ```bash
   supabase secrets set --env-file supabase/functions/.env
   ```
   Keep `TOKEN_ENCRYPTION_KEY` safe. Changing it makes stored tokens unreadable, and everyone would have to reconnect.
6. **Migration and deploy:** apply the migrations, then deploy:
   ```bash
   supabase db push
   ```
   ```bash
   supabase functions deploy google-calendar --no-verify-jwt
   ```

## Two-account staging test (about 15 minutes)

Use two Google accounts that are both listed as test users, and the two Baobao accounts of one couple. Test events to create first:
- **Account A:**
  - a weekly recurring event, with one instance deleted
  - an all-day event spanning two days
  - an event with a location, guests and a Meet link
  - an event marked **Private**
  - an event marked **Free**
  - a second calendar with one event
- **Account B:** anything.

1. **A (phone or desktop):** Calendar → **Connect Google Calendar**. Google's screen lists only "See the list of Google calendars you're subscribed to" and "View events on all your calendars". Approve, and you land back on Calendar with "connected".
2. **A:** My schedule shows the recurring event without the deleted instance, the all-day event on both days, the location, and a Meet-link event (in your own view only). Tick the second calendar, then **Save**: its event appears.
3. **B:** {A}'s schedule says A **hasn't shared**. B's own tab asks B to connect.
4. **A:** turn on **Share with B**, then **Save**, then **Preview**: only "Busy" blocks, with no free event and overlapping events merged.
5. **B:** reload Calendar, {A}'s schedule: the same busy blocks. In the browser's developer tools, check the `google-calendar` response: only `kind/start/end/all_day`.
6. **A:** set the main calendar to **Event details**, then **Save**. **B** sees titles and locations but no guests or Meet links, and the Private event is still "Busy".
7. **A:** set the second calendar to **"B sees nothing"**, then **Save**. B's next load no longer shows its block.
8. **A:** turn sharing off, then **Save**. B reloads and sees nothing, immediately.
9. **A:** turn sharing on again, then in Google Account → Security → Third-party connections, **remove Baobao Universe's access**. A reloads Calendar and sees a "Reconnect" card. B sees "needs reconnecting" and no blocks. A reconnects, and the settings are still there.
10. **A:** **Disconnect**. In Google, the connection is gone. B sees "hasn't connected".
11. **Time zones:** set B's computer to another time zone and reload. Timed blocks move to local time; all-day blocks keep their dates.
12. **B:** connect too. Each of you sees your own and the other's view independently. A third account in another couple sees neither of you.

## Staging checklist (Phases 1–5)

Still open:

1. **Schema export** (`LEGACY-CONTENT.md` §1). Apply all migrations to staging. Confirm the songs and diary constraints and that nobody has two authored diary entries on one day. **The anonymous-access claim in `REPO-REVIEW.md` stays unverified** until the export shows the live policies.
2. **Legacy diary authorship:** your decision, then `admin_assign_legacy_content` with an author, or per-entry updates.
3. **Auth:** email confirmation, magic links redirecting to the Pages URL, invite links across devices.
4. **Storage:** real image and MP3/M4A uploads within the bucket's type and size limits; signed URLs refused for the other couple; audio Range playback from the storage CDN; one-hour signed-URL refresh; deleting a track removes the file; memory images in the private bucket.
5. **Telegram:** BotFather settings, webhook with secret, live test (`TELEGRAM-SETUP.md`), pg_cron reminder job.
6. **Edge Functions:** deploy `telegram-webhook`, `send-reminders`, `pet-sync` and `google-calendar` with `--no-verify-jwt`; secrets set; CORS from GitHub Pages and from the extension; `functions.invoke` error shapes.
7. **Extension:** point `settings.js` + `manifest.json` at staging, then run the Phase 3 manual test (link, import, feed both ways, offline, unlink).
8. **Phones:** iOS Safari audio when the screen locks or the tab is in the background; Android lock-screen controls; Calendar and Diary layouts on a small phone.
9. **Google Calendar:** the OAuth setup above and the two-account test, including revoking from the Google account side and the weekly re-consent while the app is in Testing.

When you're ready for item 9, I'll ask for the Google OAuth client ID and secret. Paste them into Supabase secrets yourself, or use the secure prompt here, never the chat.
