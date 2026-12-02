# Repo and schema review (Phase 0)

Reviewed on 2 Dec 2026: the website at commit `cbc0cb1`, plus the attached Xiaobaobao extension v2.0.2.

## Website as found

The site is static: `index.html`, `style.css` and `script.js`, served by a static host (probably GitHub Pages). It has no build step. `supabase.js` creates a browser client with the project URL and its **publishable** key. Publishing that key is expected and safe *only* when RLS protects every table.

| Feature | Storage | Notes |
| --- | --- | --- |
| Songs | `public.songs` (`songs.sql`: id, title, youtube_url, youtube_id, lyrics, created_at) | YouTube embed + lyrics. Upload modal inserts directly. The 21 MP3s in `/songs` and the lyrics in `archive/lyrics.md` are static files that are **not** linked from the app. |
| Diary | `public.diary_entries` (entry_date, feeling, note, additional_information, is_special_day, special_day_type, created_at) | Calendar view; edit and delete use `id`. No author column, so entries can't be attributed. |
| Memory Wall | `public.memories` (image_url, caption, memory_date, location, created_at). Files go to the **public** bucket `memory-images/uploads/…` and are shown via public URLs. | Older static photos are in `/images` (the commented-out list in `script.js`). |
| Monthly Videos | `public.monthly_videos` (title, description, month, year, drive_url, thumbnail_url, created_at) | Google Drive preview links. Videos stay in Drive. |

**Access model today (UNVERIFIED).** The site has no sign-in, and every read and write goes through the publishable key. That suggests the live policies allow the anon role to read and write all four tables, which would let anyone with the URL (and the key in the page source) read and change the diary. **This hasn't been confirmed.** The live policies couldn't be read from here, and the site may rely on settings this review can't see. It stays marked unverified until the export in [`LEGACY-CONTENT.md`](LEGACY-CONTENT.md#1-export-the-live-schema-and-policies) is inspected.

**Bugs and risks found and fixed in Phase 1**
- **XSS (script injection):** lyrics, memory captions and image URLs were inserted with `innerHTML`. They are now escaped or set as text. This matters once a second account can write data.
- Diary dates like `2026-03-06` were parsed as UTC, which can show the previous day in negative-offset timezones. Dates are now parsed as local.
- The fixed start date `2026-02-06` for the love counter and monthsary is now the couple's "together since" setting.
- `@supabase/supabase-js@2` was unpinned, so the CDN could ship breaking changes. It is now pinned to `2.49.4`.
- Load errors raised `alert()` pop-ups on every page when a request failed. Pages now load only inside a signed-in couple space.

**Deployed schema and policies: not inspected.** This environment's network policy blocks `xobbrvxbbbdokvgfvsga.supabase.co`, and an anon key can't read policies anyway. The columns above are inferred from `songs.sql` and the queries in `script.js`. The test baseline (`supabase/tests/01_legacy_baseline.sql`) reproduces them. **Before applying anything to production**, run the export query in [`LEGACY-CONTENT.md`](LEGACY-CONTENT.md#1-export-the-live-schema-and-policies) and share the output, so the migrations can be checked against the real columns, constraints and policy names.

## Extension as found (v2.0.2)

- MV3. Permissions: `activeTab`, `scripting` and `storage`, plus optional host permissions. The CSP restricts `connect-src` to `127.0.0.1:43187` (local AI).
- `life.js` holds the pure state transitions behind the pet: `normalize`, `transition` and `summary`. State covers energy, happiness, friendship, naps (5–15 min), hourly meals, favourite foods (burger, onigiri) and a 1-minute care cooldown. There is **no absence penalty**.
- `background.js` serialises life actions through a queue and stores `companionProfile` in `chrome.storage.local`. Settings, position, site permissions, wardrobe (`accessory`) and theme are local preferences. The AI pairing token lives in session storage.
- The art is one atlas, `assets/xiaobaobao-main.webp`: 768×1144, an 8×11 grid of 96×104 frames. Row 0 = idle/talk/sleep (frame 3 = closed eyes), 1/2 = walk, 3 = fall/stretch, 4 = happy, 5 = dance, 6 = think/eat/read, 7 = wave/poke, 8 = sit, 9–10 = look. The web pet will reuse this atlas and these rows unchanged, as `STYLE-GUIDE.md` requires.
- `tests/life.cjs` and `tests/background.cjs` pass unchanged (`node tests/*.cjs`).
- **Conflict to resolve in Phase 3:** `AGENTS.md` and `PRIVACY.md` say *no cloud sync*. Your request (server-owned pet state shared with the website) overrides that, so Phase 3 will:
  - make sync explicit and revocable
  - sync only the pet's game state (never browsing data, page text, position, site permissions or AI credentials)
  - update `AGENTS.md`, `PRIVACY.md` and the version labels together

## Target architecture

```
Browser (static site, later a mobile app) ──supabase-js──▶ Supabase
Chrome extension ──revocable device token──▶ Edge Functions
Telegram ──webhook (secret header)──▶ Edge Function telegram-webhook
pg_cron ──every 5 min──▶ Edge Function send-reminders
Google OAuth ──callback──▶ Edge Function google-calendar (tokens encrypted, server-only)
```

- **One Supabase database.** Every row is scoped by `couple_id`, plus an owner column (`author_id`, `user_id` or `created_by`).
- **Business rules live in Postgres functions and RLS**, so the website, the extension, Telegram and a future mobile app all share one implementation:
  - pairing (Phase 1)
  - exercise balances (Phase 2)
  - idempotent pet actions (Phase 3)
- **Edge Functions** handle only integrations that need secrets: Telegram, Google, and the extension's device tokens.

## Phases

| Phase | Scope |
| --- | --- |
| **1 (this branch)** | Individual sign-in, couple spaces with invite links, RLS on all existing tables, private media bucket, protected Home dashboard, a procedure for legacy content |
| **2 (done, local only)** | Telegram linking (single-use codes), group linking, `/log` replies to videos, DM guided flow, idempotent logging, corrections, targets with history, carry-over balances, server-side reminders |
| **2b (done, local only)** | Exercise dashboard: balances, history, weekly totals, on-time rate, streaks, % of goal comparison, optional labelled calorie estimate |
| **3 (done, local only)** | Xiaobaobao on the website, server-owned pet state, idempotent care actions, extension device linking, one-time import with conflict choice |
| **4 (done, local only)** | Couple music library with uploads, persistent background player; diary with one entry per person per day, emotions, per-entry sharing |
| **5 (done, local only)** | Google Calendar per partner: calendar choice, busy-only by default, details opt-in, disconnect and revoke |
