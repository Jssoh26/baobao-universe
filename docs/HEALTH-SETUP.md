# Health, food bot and Baobao Fit: setup

What the owner runs to turn on everything in [HEALTH-ECOSYSTEM.md](HEALTH-ECOSYSTEM.md).
None of it happens by itself: merging the code changes only the website.

Do the steps in order. Values in `<angle brackets>` are placeholders.
Never paste a token or key into a chat, an issue or a screenshot.

## 0. Before you start

* The Supabase CLI is linked to the right project. In PowerShell, from the
  repository folder:
  ```powershell
  Get-Content supabase\.temp\project-ref
  ```
  It must print your production project ref. If not, stop and run
  `supabase link` first.
* Take a backup first ([BACKUP-RESTORE.md](BACKUP-RESTORE.md)).

On Windows, run this once per PowerShell window before any `npx.cmd supabase…`
command:
```powershell
$env:NoDefaultCurrentDirectoryInExePath = "1"
```

## 1. Database (migrations)

All changes are new tables and functions. No existing row is changed or
removed, and every migration has rollback notes at the top.

| Migration | Adds |
|---|---|
| `20261213090000_exercise_monthly.sql` | Monthly exercise totals for the charts (PR #12; skip if already pushed) |
| `20261214090000_health_profiles.sql` | Health profiles, private sharing switches, targets, food, water and weight logs |
| `20261215090000_nutrition_bot.sql` | Food bot linking, drafts awaiting Confirm, AI rate limits |
| `20261215100000_health_trends.sql` | Day/week/month/year trends (missing days stay empty, never zero) |
| `20261216090000_fitness_companion.sql` | Baobao Fit: EXP ledger, levels, forms, challenges, rest days, wardrobe |
| `20261217090000_couple_challenges.sql` | Couple challenges, achievements, events |
| `20261218090000_keep_health_on_switch.sql` | Someone who switches from a solo space to their partner's keeps their own health and fitness data |

See what would be applied (changes nothing):
```powershell
npx.cmd supabase@2.122.1 db push --dry-run
```
You should see the migrations above that aren't on the server yet, in this
order, and nothing older. Then apply them:
```powershell
npx.cmd supabase@2.122.1 db push
```
Type `Y` when asked. It should end with `Finished supabase db push.`

Push the database **before** merging the website code: the new pages call
these functions. Until then, Health and Baobao Fit show a friendly error,
and the rest of the site works as before.

## 2. The food bot (Telegram)

The food bot is a **second bot**, separate from the exercise bot, with its own
token and webhook.

### 2a. Create it with BotFather

1. In Telegram, open **@BotFather** and send `/newbot`. Give it a name (e.g.
   *Baobao Kitchen*) and a username ending in `bot`.
2. Copy the token it sends. It controls the bot: keep it secret.
3. Leave **privacy mode on** (the default). In groups the bot only needs
   commands (photos with the caption `/food`), replies to it and mentions.
4. Optional: `/setcommands`, choose the bot, and paste:
   ```
   food - Log a meal: send a photo with this caption, or type it
   today - Calories, macros, water and exercise today
   calories - Calories left today
   protein - Protein so far
   history - The last 7 days
   targets - Your daily targets
   edit - Fix or remove a recent meal
   help - How it works
   ```

### 2b. An Anthropic API key (for photo estimates)

Create a key in the Anthropic Console (console.anthropic.com → API keys).
Without it the bot still works for typed meals (`/food lunch chicken rice 600`)
and says that photo estimates aren't set up.

### 2c. Secrets

1. Make a webhook secret (any long random string). In PowerShell:
   ```powershell
   -join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
   ```
2. Copy `supabase/functions/.env.nutrition.example` to
   `supabase/functions/.env.nutrition` and fill in the token, the bot's
   username (without `@`), the webhook secret and the Anthropic key. Git
   ignores this file.
3. Upload only these secrets (the exercise bot's and calendar's stay as they
   are):
   ```powershell
   npx.cmd supabase@2.122.1 secrets set --env-file supabase/functions/.env.nutrition
   ```
   It should print `Finished supabase secrets set.`

`APP_BASE_URL` (already set for the exercise bot) is reused for links back to
the website. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to
functions automatically. No key ever reaches the website code.

### 2d. Deploy the function

Telegram can't send a Supabase login, so JWT checking is off for this function.
It checks Telegram's secret header instead and refuses everything else.
```powershell
npx.cmd supabase@2.122.1 functions deploy nutrition-bot --no-verify-jwt
```

### 2e. Point Telegram at it

In PowerShell (replace the three placeholders; nothing is saved to disk):
```powershell
$token = Read-Host "Food bot token"
$secret = Read-Host "Webhook secret"
Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$token/setWebhook" -ContentType "application/json" -Body (@{
  url = "https://<project-ref>.supabase.co/functions/v1/nutrition-bot"
  secret_token = $secret
  allowed_updates = @("message", "callback_query")
  drop_pending_updates = $true
} | ConvertTo-Json)
```
It should answer `ok: True` and `Webhook was set`. Check it any time with:
```powershell
Invoke-RestMethod "https://api.telegram.org/bot$token/getWebhookInfo"
```
`pending_update_count` should be 0 and there should be no `last_error_message`.

### 2f. Link and try it

1. On the website: 🥗 Health → Food → *Food bot on Telegram*. Tick the consent
   box (photos go to Anthropic for analysis and aren't stored), then **Link
   the food bot**. Telegram opens with `/start <code>`; press Start.
2. Send a photo of a meal. You get an estimate with **Confirm / Edit /
   Discard**. Nothing is saved until Confirm.
3. Optional, for your couple group: add the bot to the group, press **Link our
   group** on the website, and post the `/linkgroup <code>` it shows inside
   the group.

## 3. How the AI is configured

* Model: `claude-opus-5-5` through the official Anthropic SDK, with
  structured JSON output. Change it with the `NUTRITION_AI_MODEL` secret
  (no redeploy needed).
* Refusal fallbacks are on: if the model declines a request, the API retries
  it on a fallback model automatically (`fallbacks: "default"`).
* Every number the AI returns is clamped in the function and checked again by
  the database. Calories, EXP and ownership are always worked out on the
  server, never taken from a browser or a message.
* Limits per person: 12 AI calls an hour and 50 a day. Over the limit, or if
  the AI is down, the bot says so and offers typed entry.
* Photos: only Telegram's file id is kept while a draft waits for
  Confirm/Edit/Discard; it is cleared once decided, and drafts are deleted
  after 7 days. The image itself is never stored.
* Cost: each photo is one request (two if you correct it in words). Check
  current prices in the Anthropic Console; set a monthly spend limit there.

## 4. The website

After the migrations: merge the pull request. GitHub Pages rebuilds in a minute
or two. The app's offline cache moves to `baobao-shell-v8`, so phones pick up
the new pages on their next visit (or after closing and reopening the app).

Quick check on the live site, signed in:
* The menu: Home, Pet and Calendar on their own, then three groups that drop
  down: 💪 Fitness & food (Exercise, 🍽️ Food tracker, Health, Baobao Fit),
  🎞️ Our moments (Songs, Memories, Videos) and 💌 Just us (Diary, Our Space).
  The Food tracker opens Health on its Food tab.
* 🥗 Health: fill in the profile, log a meal, water and a walk; Trends shows
  the day (other days grey, not zero).
* 🏆 Baobao Fit: Xiaobaobao shows level, EXP and today's three challenges.
* 💞 Together: propose a small challenge; your partner sees a dot on the tab
  and can accept it.
* Exercise, Songs, Diary, Memories, Videos, Pet, Calendar and Our Space work
  as before.

## 5. Events (double EXP weeks and featured challenges)

There is no admin screen yet; add events in the Supabase SQL editor. A global
event (everyone), with a featured couple challenge:
```sql
insert into public.fitness_events
  (key, name, description, emoji, starts_on, ends_on, exp_multiplier,
   challenge_title, challenge_kind, challenge_activity, challenge_mode, challenge_target, challenge_days)
values
  ('newyear-2027', 'New Year week', 'Everything you log earns double EXP.', '🎆',
   '2026-12-28', '2027-01-03', 2,
   'New Year steps', 'steps', 'steps', 'together', 70000, 7);
```
* For one couple only, add `couple_id` (from `public.couples`).
* `exp_multiplier` is 1 to 2 and applies to daily activity EXP. Events last at
  most 62 days. The featured challenge is optional; leave its columns null.
* `challenge_kind`: `reps`, `seconds`, `minutes`, `steps` or `active_days`.
  `challenge_activity` is an activity or exercise name (`walk`, `plank`,
  `squats`…) or `any`. `challenge_mode`: `together` (combined) or `each`.
* To end one early: `update public.fitness_events set ends_on = current_date - 1 where key = '<key>';`
  Deleting it is also safe; challenges started from it are kept.
* EXP amounts, caps, form thresholds and challenge targets are rows in
  `fitness_rules`, `fitness_forms`, `challenge_templates` and
  `fitness_rewards`, so they can be tuned the same way.

## 6. Running it locally

Needs Node 20+, PostgreSQL 16 and Playwright's Chromium.
```bash
npm install
```
Point the tests at a local Postgres (they create their own database):
```bash
export PGHOST=localhost PGPORT=5432 PGUSER=postgres
```
Database tests only (applies every migration to a fresh database, then runs
`supabase/tests/*.test.sql`):
```bash
bash supabase/tests/run.sh
```
Everything (database, bots with a mock Telegram and mock AI, and browser
journeys against the real local database):
```bash
npm test
```
To look at the site against the local database, run any single browser test,
e.g. `node tests/web/fitness.mjs`, with `SCREENSHOT_DIR` set to keep its
screenshots.

## 7. Known limitations

* Food estimates are estimates. The bot shows a confidence level and every
  item can be edited before or after saving. Not medical advice.
* Calorie targets use Mifflin-St Jeor and stay conservative; under-18s get no
  calorie target. Exercise calories are approximate (per-rep and per-minute
  values scaled by body weight).
* Steps are typed in; there is no phone step-counter or wearable sync.
* The food bot needs the webhook set up in section 2; nothing is checked until
  a message arrives. If the Anthropic key is missing or out of credit, photo
  estimates stop and typed entry still works.
* Events are added with SQL (section 5); there's no admin screen yet.
* EXP is recalculated for the last 7 days whenever the page loads, so a log
  edited more than a week later doesn't change EXP already given.
* The Telegram exercise bot and the food bot are separate links: linking one
  doesn't link the other.
