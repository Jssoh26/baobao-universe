# Setup and environment variables

Secrets never go in the static site or in git. The browser only gets the Supabase project URL and its **publishable (anon) key**. All other secrets live in Supabase Edge Function secrets (`supabase secrets set …`).

## Variables by component

| Name | Where it lives | Phase | Purpose |
| --- | --- | --- | --- |
| `SUPABASE_URL` | `supabase.js` constant (public); auto-injected into Edge Functions | 1 | Project URL |
| `SUPABASE_ANON_KEY` | `supabase.js` constant (public); auto-injected into Edge Functions | 1 | Publishable key. Safe to expose only because RLS covers every table. |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions only (auto-injected). **Never** in the browser or the extension. | 2+ | Server-side writes after verifying Telegram, Google or the extension |
| `TELEGRAM_BOT_USERNAME` (website) | `supabase.js` constant (public) | 2 | Bot username for the "Open Telegram" links. Empty = show the code only. |
| `APP_BASE_URL` | Edge Function secret | 2+ | Public site URL, e.g. `https://jssoh26.github.io/baobao-universe/`, used for links in bot messages and OAuth redirects |
| `TELEGRAM_BOT_TOKEN` | Edge Function secret | 2 | From @BotFather |
| `TELEGRAM_BOT_USERNAME` | Edge Function secret | 2 | Bot username without `@`. Used to build `t.me` links. |
| `TELEGRAM_WEBHOOK_SECRET` | Edge Function secret | 2 | Random string Telegram echoes in `X-Telegram-Bot-Api-Secret-Token`. Requests without it are rejected. |
| `REMINDER_CRON_SECRET` | Edge Function secret, plus a Vault secret read by `pg_cron` | 2 | Authorises the scheduler's call to `send-reminders` |
| `GOOGLE_CLIENT_ID` | Edge Function secret | 5 | OAuth client (Web application) |
| `GOOGLE_CLIENT_SECRET` | Edge Function secret | 5 | OAuth client secret |
| `GOOGLE_REDIRECT_URI` | Edge Function secret | 5 | `https://<project-ref>.supabase.co/functions/v1/google-calendar/callback` |
| `TOKEN_ENCRYPTION_KEY` | Edge Function secret | 5 | 32-byte base64 key. Encrypts Google refresh tokens at rest. |

Phases 2–5 will add a `supabase/functions/.env.example` that lists these, and each phase's notes will say exactly which ones it needs.

## Supabase (Phase 1)

1. **Auth → Providers → Email:** enable it. Keep **Confirm email** on (recommended).
2. **Auth → URL Configuration:**
   - **Site URL:** your site, e.g. `https://jssoh26.github.io/baobao-universe/`
   - **Redirect URLs:** add the same URL, and `http://localhost:8000/` for local testing.

   Magic links, email confirmations and invite links all come back to this page.
3. Optional: **Auth → Rate limits and CAPTCHA.** Anyone can create an account (that is how a partner joins), but nobody can see a couple's data without being one of its two members.
4. Apply the migrations: `supabase link --project-ref <ref>` then `supabase db push`. Do this on staging first. See [LEGACY-CONTENT.md](LEGACY-CONTENT.md).
5. To use a staging project, change the two constants in `supabase.js` on a staging branch.

### Run the site locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000/.

### Database tests (no Supabase needed)

You need PostgreSQL 15+ installed locally (`psql` on PATH). Then run:

```bash
PGHOST=/var/run/postgresql PGUSER=postgres npm run test:db
```

This creates a throwaway `baobao_test` database with Supabase-style roles, `auth.uid()` and the storage tables. It loads a reconstruction of today's schema with legacy rows and open policies, applies `supabase/migrations/*`, then tests:
- the RLS rules with two couples and an outsider
- invite expiry, reuse and revocation
- diary privacy
- storage folder rules

### Browser smoke test

This uses Playwright and Chromium. The test swaps the Supabase CDN script for `tests/web/mock-supabase.js`, so it needs no network or credentials.

```bash
npm run test:web
```

## Telegram and the reminder scheduler (Phase 2)

See [TELEGRAM-SETUP.md](TELEGRAM-SETUP.md) for the BotFather steps, secrets, function deploys, `setWebhook`, the pg_cron/pg_net schedule and a live test.

Local tests need no Telegram or Supabase credentials:

```bash
export PGHOST=/var/run/postgresql PGUSER=postgres
npm install          # pg, for the Node tests
npm run test:db && npm run test:telegram && npm run test:exercise-web
```

## Xiaobaobao pet sync and the Chrome extension (Phase 3)

There are no new secrets. `pet-sync` uses the automatic `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. It checks website users' Supabase JWTs itself, and checks extensions by their device token.

```bash
supabase functions deploy pet-sync --no-verify-jwt
```

The extension's sync endpoint is in `extension/settings.js` (`sync.endpoint`, `sync.apikey`), and its host is allowed in `extension/manifest.json` (`connect-src`). For a staging project, change both on a staging branch. `extension/tools/release.py` checks that they match.

To install or update the extension, see [PHASE-3.md](PHASE-3.md#install-or-update-the-extension-load-unpacked).

## Google Calendar (Phase 5)

See [PHASE-5.md](PHASE-5.md#google-oauth-setup) for the Google Cloud steps, the secrets (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`, `APP_BASE_URL`) and the deploy command (`supabase functions deploy google-calendar --no-verify-jwt`).

## Home-screen widgets

Each person can make a private widget link on the Our Space page. The `widget` function exchanges it for a read-only summary: days together, today's exercise for both of you, Xiaobaobao and today's plans. Scriptable (iPhone, `widget/baobao-widget-ios.js`) and KWGT (Android) display it.

There are no new secrets. It reads calendars with the same code and secrets as `google-calendar`, so deploy that first.

```bash
supabase db push
supabase functions deploy widget --no-verify-jwt
```

Only a hash of each link's token is stored. Making a new link or turning it off on the Our Space page stops the old one straight away. The summary follows the same partner-sharing rules as the website, so a partner's busy-only calendar never shows event titles.
