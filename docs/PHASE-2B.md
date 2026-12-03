# Phase 2b: exercise stats

The stats sit on the Exercise page, under the two balance boards. They read the same check-ins as the Telegram bot and reminders, through one day-by-day calculation (`exercise_ledger`). The bot's balances (`exercise_balances`) now come from that same calculation too, so the dashboard and the bot can't disagree. Nothing here touches the live Supabase project.

## What it shows (for each of you, 7-day or 30-day view)

- **On-time rate**, **average completion**, **current and longest streak**, **reps** in the range, and **reps carried into today**.
- **Daily goal completion:** one cell per day. The shade shows completion, and an icon shows status: ✓ on time, ✗ not on time, – no goal, … today. Tap a cell for that day's per-exercise detail, e.g. *Push-ups 7/10 (+10 carried)*.
- **Weekly reps by exercise:** a table with weeks starting Monday.
- **Workout history:** a collapsible list of every day that had a goal.
- **Fair play:** your on-time rates side by side, plus who is ahead and why.

## How the scoring works (also shown on the page)

| Measure | Definition |
| --- | --- |
| Day with a goal | At least one of your exercises has an active target that day. Days before you started, or while an exercise is removed, have no goal and are skipped. |
| Daily completion | The average over that day's exercises of `min(100%, reps / that day's own target)`. **Carry-over isn't included**; it's shown separately. Each exercise counts equally, whatever its rep count. |
| On time | Every exercise ended the day with **nothing remaining**: today's target *and* any carried-over reps. |
| On-time rate | On-time days ÷ days with a goal, over the **finished** days in the range. Today shows as "in progress" and is never counted. |
| Current streak | On-time days in a row up to now. Days with no goal are skipped. An unfinished today doesn't break the streak, and finishing today on time adds to it. |
| Longest streak | The longest such run ever. |
| Who's ahead | Higher on-time rate first, then higher average completion. Both are measured against each person's *own* goals, so different exercises and targets compete fairly. Raw reps never decide it. |

**How carry-over affects the numbers.** Reps you owe from earlier days don't lower a day's completion, but that day isn't **on time** until they're paid off. A missed day therefore hurts twice: that day scores 0% and isn't on time, and the next day needs the extra reps to count as on time. Your streak picks up again once the carry-over is cleared. For example, if 12 Nov is missed, 13 Nov can be 100% complete and still not on time while 30 carried reps remain.

Fixing or removing a check-in, or changing a target, recalculates everything from the affected day onward, because nothing is stored: it's all calculated from the check-ins and the target history.

## Files

| File | Change |
| --- | --- |
| `supabase/migrations/20261204090000_exercise_stats.sql` | `exercise_ledger()` (one row per person, exercise and day). `exercise_balances()` is rebuilt on top of it with the same results. Adds `get_exercise_stats(7 or 30)`, which only ever covers the caller's own couple and today's date. The per-person and couple stats functions are internal and can't be called by users. |
| `index.html`, `exercise.js`, `style.css`, `app.js` | Stats panel, 7/30 toggle, tiles, day strip with tap details, weekly table, history, fair-play comparison, explainer. Stats are cleared on sign-out and refresh after every check-in or correction. |
| `supabase/tests/30_phase2b_stats.test.sql` | 37 assertions over a scripted 17-day history |
| `tests/web/phase2b-stats.mjs` | Browser test against the real local database (desktop and 375 px phone) |

## Checks run

- **`npm run test:db`:** 80 + 76 + 37 assertions pass. The 37 new ones cover:
  - partial days, capped completion (13 of 10 counts as 100%) with carry-over shown separately
  - missed days, with missed targets carried into the next day
  - two exercises weighted equally
  - a target change (old days keep the old target)
  - removed-exercise and before-start days counted as no-goal
  - today in progress, and finishing today extending the streak
  - 7 vs 30-day windows
  - a corrected check-in fixing a day, and removed check-ins turning a day into a miss (today 100% complete but not on time while 30 reps are carried)
  - a partner with no exercises (no rate rather than 0%)
  - weekly totals
  - the ledger and the bot's balances agreeing
  - privacy (another couple, anonymous visitors, the internal functions)
- **`npm run test:stats-web`:**
  - The page shows exactly what the database returns.
  - The 7/30 toggle works, along with tap details, the weekly table, the history and the fair-play leader.
  - A fix made on the page updates the rate and streak.
  - On a phone there's no sideways scroll.
  - A second couple's page contains none of your data.
- `npm run test:telegram`, `test:web` and `test:exercise-web` still pass. The rebuilt `exercise_balances` gives identical results.

## Left for later

- Calorie estimates.
- Day boundaries come from the couple's *current* timezone, and check-ins keep the workout date they were given. Changing the timezone later doesn't move old check-ins.
