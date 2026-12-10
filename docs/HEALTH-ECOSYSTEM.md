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
   * Tunable values in tables: `fitness_rules` (EXP amounts, caps, grace days, dips), `fitness_forms`, `challenge_templates` (targets grow per level up to a cap), `fitness_rewards`.
   * Per person: `fitness_companions` (outfit, weekly rest days, highest form, ascensions, last level seen), `fitness_rest_days` (one-off, planned ahead), `fitness_exp_ledger` (unique `source_key` per person = no double awards), `daily_challenges`, `custom_challenges` (up to 5), `fitness_inventory`.
   * EXP is computed by the server from the real logs whenever the page asks (`get_my_fitness`): reps, timed activity and steps (each capped per day), a meal logged (same EXP whatever you eat), water goal, challenges done, 7-day streaks. Late or removed logs from the last week are re-counted. The browser never sends EXP.
   * Level curve: going from level L to L+1 needs `40 + 3·L` EXP (level 2 after one good day; level 300 = 146,510 EXP, years of steady activity).
   * Forms need **level and consistency** (active days in the last 30): Fit 20 + 8 days, Buff 60 + 12, Strong 120 + 16, Legendary 200 + 20. A form, once earned, is kept. Never from body weight. Cosy and slim outfits are styles anyone can choose.
   * Rest: up to 3 weekly rest days plus up to 6 one-off planned days a month; they never count as inactive and keep streaks going. After 3 unplanned inactive days, −5 EXP a day (−10 after 2 weeks, −15 after a month), never below the start of your current level, and the first active day back earns +20.
   * Ascension at level 300 (type ASCEND): back to level 1 with a star, a halo and a starry background; every reward and form is kept.
   * The partner sees your companion's level, form, outfit and streak, never your logs, EXP history or breaks.
   * The art uses the original sprite frames only. Outfits are a colour layer masked by the sprite sheet itself (clipped to the torso and multiplied, so outlines and shading stay his own); accessories, auras and backgrounds are separate pixel SVG layers.
4. `20261217090000_couple_challenges.sql`
   * `couple_challenges`: one partner proposes, the other accepts or declines (invites lapse after 3 days), and it runs from that day for 1–30 days. Goals are reps, seconds, minutes, steps or active days, for one activity or any, either **together** (combined) or **each** (both must reach it). At most 3 open at once. Progress is computed from both partners' real logs; finishing it pays each partner a `couple_challenge` amount of EXP (50) through the same ledger, once (`couple:<id>`). Either partner can stop an active one; only the proposer can withdraw an invite.
   * `achievements` + `achievement_unlocks`: 12 personal badges (first move, 7-day streak, 20 active days, 10 challenges, comeback, levels 10/50/100, each form) and 5 couple badges (first couple challenge, five of them, both active on the same day, both Fit, combined level 100). Checked by the server; personal ones are removed with "delete my health data", couple ones stay.
   * `fitness_events`: date-boxed (≤ 62 days), global or for one couple, with an EXP multiplier of 1–2× on activity EXP and an optional featured couple challenge. This is the hook for seasonal events; for now they are added with SQL (see `docs/HEALTH-SETUP.md`).
   * `get_couple_hub` (the 💞 Together tab): both companions' level and form, both active days this week, and the week's minutes/steps/reps. A partner's numbers show only if they share their health summary, and the combined totals only when both do.
   * Lock order: every fitness sync takes the couple's lock before the person's, so two partners syncing at once queue instead of deadlocking.

5. `20261218090000_keep_health_on_switch.sql`
   * Switching from a solo space to a partner's space (with an invite link) deletes the solo space. A person's own health and fitness rows (profile, logs, meals, drafts, companion, personal badges) are moved to the new space first, so they aren't deleted with it.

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
