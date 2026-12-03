# Phase 2: Telegram exercise challenge, reminders, exercise page

Nothing in this phase touches the live Supabase project or existing content. Everything is tested on the local Postgres with a mock Telegram.

## The rule

For each person and each exercise, every day in the couple's timezone:

```
remaining today = max(0, today's target + carryover - reps logged today)
carryover tomorrow = remaining today
```

- **Example:** a target of 10 with 7 done on Monday means 13 are due on Tuesday. Doing 15 on Tuesday means 10 are due on Wednesday (extra reps never become credit).
- **Missed days** add the full target.
- **Target changes** start *tomorrow*, and earlier days keep their old target. The one exception is the day an exercise is added, when a fix applies to today.
- **Removing an exercise** pauses it from tomorrow and clears its carry-over. Its history is kept.
- **The workout day** is decided by the time of the Telegram message (or the website click) in the couple's timezone, not by when the server processed it.
- **Corrections** mark the original check-in as corrected (it's kept for history) and add the fixed one. Balances are always calculated from the check-ins, so every later day updates automatically.

## Files and migration

| File | What it is |
| --- | --- |
| `supabase/migrations/20261203090000_exercise_and_telegram.sql` | **Tables:** exercises, target history, check-in logs (idempotency key, video reference, corrections), reminder settings and deliveries, Telegram accounts, groups, link codes, processed updates, DM sessions. **Logic:** balance calculation, website functions, bot functions (server-only), reminder claiming. **Access rules:** the couple can read; writes only through the functions; Telegram internals are hidden. |
| `supabase/functions/_shared/telegram-bot.mjs` | Bot logic: linking, group `/log` (reply to a video or as its caption), guided `/checkin` in DM, `/today`, `/undo`, `/cancel`, the secret-header check, duplicate update handling |
| `supabase/functions/_shared/reminders.mjs`, `exercise-format.mjs`, `telegram-api.mjs`, `supabase-rpc.mjs` | Reminder runner, message formatting, Telegram client, database adapter |
| `supabase/functions/telegram-webhook/index.ts`, `send-reminders/index.ts` (+ `deno.json`) | The two Edge Function entry points (type-checked with Deno 2.5) |
| `supabase/functions/.env.example` | Environment variable names |
| `supabase/admin/schedule_reminders.sql` | pg_cron + pg_net job (run by hand; not a migration) |
| `exercise.js`, `index.html`, `style.css`, `supabase.js`, `app.js`, `script.js` | Exercise page: both partners' boards, recent check-ins, Fix and Remove on your own check-ins, logging from the website, exercises and targets, reminder settings, Telegram and group linking. A Home tile shows the reps left today. |
| `supabase/tests/20_phase2_exercise.test.sql` | 76 SQL assertions |
| `tests/telegram/*.mjs` | 13 end-to-end bot and reminder tests against the real database |
| `tests/web/phase2-exercise.mjs` | Browser test of the Exercise page against the real database |
| `docs/TELEGRAM-SETUP.md` | BotFather, webhook and scheduler steps, and the live test |

## Security checks

- **Linking:**
  - Codes are 8 characters, single-use, last 10 minutes, and are stored only as a SHA-256 hash.
  - Making a new code cancels the previous one.
  - A personal code only works in a DM. A group code only works when its creator posts it in a group.
  - One Telegram account links to one person, and a group links to one couple.
- **Who can log:** every log, `/today`, `/undo` and check-in is checked in the database (`_tg_actor`). The sender must be a linked account, writing in their own DM with the bot or in their couple's linked group. The exercise must be one of the sender's own. A video only counts as evidence if the sender posted it.
- **Duplicates:**
  - Telegram update ids are claimed once (a failed update is released for retry).
  - Every check-in has an idempotency key (chat + message, DM check-in id, or website request key), enforced by a unique index.
  - The same video can't count twice for one exercise.
  - A double tap on a button and a double submit on the website both count once.
- **Webhook:** requests need Telegram's `secret_token` header (constant-time compare). Reminders need `Authorization: Bearer REMINDER_CRON_SECRET`.
- **Edits:** an edited Telegram message is ignored, so editing a `/log` message never counts twice.

## Checks run

- `npm run test:db`: 80 Phase 1 and 76 Phase 2 SQL assertions pass. The Phase 2 ones cover:
  - the 10/7/13/15/10 example
  - missed days and over-completion
  - several exercises
  - target history
  - corrections
  - midnight in Singapore vs New York
  - linking rules
  - reminders (window, fallback to DM, retry, exactly once)
  - a second couple reading or changing nothing of the first
- `npm run test:telegram`: 13 tests pass:
  - group video + reply
  - caption command
  - partner's video refused
  - another couple's member and a stranger refused
  - duplicate update ids
  - concurrent check-ins (all count)
  - concurrent retries (count once)
  - `/undo` repeated
  - DM guided flow with double taps
  - midnight boundary
  - website corrections
  - reminder retry after a Telegram error
  - secret checks
- `npm run test:exercise-web` and `npm run test:web` both pass in the browser.
- `deno check` passes for both Edge Functions.

## Still needs a live check

- The real Bot API (message formatting, button callbacks, video and caption updates from phones, supergroup migration).
- Edge Function deployment and secrets.
- pg_cron + pg_net calling the function.
- The migrations against your real schema (still blocked on the schema export).

Follow the live test in `docs/TELEGRAM-SETUP.md`.

## Not in this phase

The stats dashboard is Phase 2b: weekly totals, on-time completion rate, streaks, % of goal comparison and the optional calorie estimate. The tables needed for it are already in place.
