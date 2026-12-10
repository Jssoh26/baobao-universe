# Health ecosystem: assessment and plan

This adds health profiles, food tracking (website and a second Telegram bot), an
integrated dashboard, a fitness companion with levels, and couple challenges.
Everything is additive: no existing table, function or page is removed, and
existing records are not rewritten.

## What exists today (assessment)

| Area | Current design | What the new work reuses |
|---|---|---|
| Front end | Static pages (`index.html` + one script per page), sidebar `goTo(n)`, inner tabs (`tabs.js`), PWA cache in `sw.js` | Two new pages: **🥗 Health** (page 10) and **🏆 Baobao Fit** (page 11), same tab pattern |
| Accounts | Supabase Auth; `profiles`, `couples`, `couple_members` (max 2); `current_couple_id()`, `is_partner_or_self()` | All new rows carry `user_id` + `couple_id`; RLS uses the same helpers |
| Rules | Security-definer RPCs with `search_path = ''`; clients never write tables directly | Same: every write is an RPC that checks `auth.uid()` |
| Exercise | `exercises`, versioned `exercise_targets`, `exercise_logs` (idempotency keys, voiding), `exercise_ledger()` | Calories burned, EXP and couple challenges read these, never copy them |
| Telegram | Exercise bot: `createBot()` + `createWebhookHandler()` (secret header, update de-dupe in `telegram_updates`) | Food bot copies the pattern with its **own** token, secret, update table and consent |
| Pet | Per-user Xiaobaobao (pixel atlas, `pet-sync`) | The companion draws the **same sprite, unchanged**, with pixel overlays (see STYLE-GUIDE) |
| Tests | SQL tests on a throwaway Postgres, Node tests for bots, Playwright journeys against the real local DB | Same three layers for every new feature |

Gaps found: `telegram_updates` has no bot column (update ids are per bot, so the
food bot gets its own table); calories burned were computed in the browser
(moved to SQL so the server owns the number); several inputs and selects can
overflow narrow cards (fixed globally in Phase 7).

## Data model (new migrations)

1. `20261214090000_health_profiles.sql`
   * `health_profiles`: birth date, sex, height, activity level, exercise days, goal, target weight, pace, diet preferences, allergies, preferred activities, water goal, `count_exercise`.
   * `health_sharing`: four partner switches (summary, food details, weight, goals/targets). All **off by default**.
   * `nutrition_targets`: dated history (`effective_from`), `source = calculated | manual`, with BMR/TDEE and the method used.
   * `weight_logs` (one per day, optional), `water_logs`, `food_entries` + `food_items` (calories, protein, carbs, fat, sugar, fibre, sodium, saturated fat, confidence).
   * Server-side calculation: Mifflin-St Jeor BMR × activity factor = TDEE. A gentle goal adjustment (at most −20% / −500 kcal, never below the higher of BMR and a 1,200/1,500 kcal floor). Protein by body weight, fat 30%, carbs fill the rest, WHO limits for sugar, sodium and saturated fat. Under-18s get no calorie target.
   * Exercise calories: `exercise_kcal(slug, reps, weight)` in SQL (MET-style per-rep values, scaled by latest weight).
2. `20261215090000_nutrition_bot.sql`
   * `nutrition_links` (consent time, separate from the exercise bot link), `nutrition_groups`, `nutrition_link_codes` (hashed, 10 minutes, single use, only made after consent), `nutrition_updates` (de-dupe), `nutrition_sessions` (multi-step replies), `food_drafts` (pending AI estimates: confirm/edit/discard within 24 h; only Telegram's `file_id` is kept, cleared once decided, and drafts are deleted after 7 days; never the photo), `nutrition_ai_usage` (12 AI calls an hour and 50 a day per person).
3. `20261216090000_fitness_companion.sql`
   * `exp_rules` (configurable EXP values), `exp_ledger` (unique `source_key` per person = no double awards), `fitness_companions` (style, equipped items, rest days, ascension).
   * `fitness_rewards` + `fitness_inventory`, `challenge_templates` + `daily_challenges` + `custom_challenges`, `activity_logs` (seconds, minutes and steps).
   * Level curve: going from level L to L+1 needs `40 + 3·L` EXP (level 2 after one good day; level 300 ≈ 147,000 EXP, about 2½–3 years of steady activity).
   * Forms need **EXP level and consistency** (active days in the last 30). Fit 20 + 8 days, Buff 60 + 12, Strong 120 + 16, Legendary 200 + 20. A form, once earned, is kept.
   * Inactivity: after 3 inactive days (planned rest days don't count), −5 EXP/day, −10 after 2 weeks, −15 after a month. It can never drop you below your current level's floor, and the first active day back gives a +20 welcome-back bonus.
4. `20261217090000_couple_challenges.sql`
   * `couple_challenges` (invite → accept → active → completed/expired; combined or each-person goals; progress computed from real logs), `achievements` + `achievement_unlocks` (personal and couple), `fitness_events` (date-boxed EXP multiplier ≤ 2× and featured challenges: the hook for future seasonal events).

Rollback notes are at the top of each migration. Raw records (logs) are never
overwritten by aggregates: charts are computed on read, and days with no data
come back as `null` (shown grey), never as zero.

## Telegram food bot

* A separate Edge Function, `nutrition-bot`, with its own bot token. It shares only the `_shared` helpers.
* Linking: the website makes a code once the person ticks a consent box. The box explains that photos are sent to the AI provider for analysis and are not stored. `/start CODE` in a private chat links that Telegram account to **this bot only**.
* A photo or text goes to Claude, which returns a structured estimate (items, portion, nutrients, confidence). The bot shows **Confirm / Edit / Discard**. Nothing is saved until Confirm. In groups, only the sender can press the buttons, and an estimate always belongs to its sender.
* Edit offers ½ or 1½ portions, removing an item, or typing a correction ("no sambal, half the rice"), which Claude applies to the current items. `/edit` fixes or removes a recent meal (removal asks first).
* If the AI is down, refuses, is over the rate limit or isn't configured, the reply says so and offers manual entry (`/food lunch chicken rice 600, tea 90 kcal 2p`), which needs no AI.
* Calls use the official Anthropic SDK with `claude-opus-5-5`, structured JSON output, and server-side refusal fallbacks (`fallbacks: "default"`). Every number is clamped in the function and validated again by the database.
* In groups the bot only reacts to commands, replies to it and mentions, so photos need the caption `/food` (with BotFather privacy mode on, it can't see other messages anyway).
* Commands: `/start /food /today /calories /protein /history /targets /edit /help`, plus plain questions ("how much protein left?").
* Secrets live only in Supabase Function secrets: `NUTRITION_BOT_TOKEN`, `NUTRITION_BOT_USERNAME`, `NUTRITION_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`, optional `NUTRITION_AI_MODEL`.

## Phases

1. This assessment.
2. Health profiles, targets, food/weight/water logging (DB, RPCs, Health page).
3. Food bot (Edge Function, AI module, linking, tests with mock Telegram and mock AI).
4. Dashboard and charts (hour/day/week/month/year, correlations described as patterns, not causes).
5. Baobao Fit companion (EXP, levels, forms, challenges, rewards, ascension).
6. Couple challenges, combined stats, achievements, events.
7. Responsive audit (inputs/selects/search boxes at 320–1440 px) and polish.
8. Full test run and setup documentation (`docs/HEALTH-SETUP.md`).

Nothing here is deployed by the code itself. Database pushes, function deploys
and secrets are steps the owner runs, listed in `docs/HEALTH-SETUP.md`.
