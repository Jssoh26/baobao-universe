# Staging runbook

> **Status (staging slot):** Supabase's free plan allows two projects and both are in use, so `baobao-universe-staging` couldn't be created. Until a slot is free, steps 5–6 run on a **production-shaped local database** instead (see "Local route" below). Both hosted projects stay untouched.
>
> **Done locally (December 2026):** the v2 export was rebuilt and matches production exactly (excluding Supabase-only extensions). All migrations apply on it, `npm run test:prod-shape` passes (42 checks), and the Telegram, pet, calendar and all browser suites pass on it. See [PRODUCTION-SHAPE.md](PRODUCTION-SHAPE.md).

Goal: test everything on a **separate staging Supabase project**. Production data and the legacy diary entries are never changed. The only thing that touches production is step 1, which is read-only.

Rule for every later step: **before any command that applies migrations or deploys functions, confirm the CLI is linked to staging** (shown in step 4) and stop if it isn't.

| # | Step | Touches |
| --- | --- | --- |
| 1 | Export production's schema and policies (read-only) | production, read-only |
| 2 | Create the staging project | staging |
| 3 | Install and sign in to the Supabase CLI | your computer |
| 4 | Link this repo to staging and confirm the link | staging |
| 5 | Recreate production's *shape* on staging with sample rows (no real data) | staging |
| 6 | Apply the migrations to staging | staging |
| 7 | Staging Auth settings (Site URL, redirect URLs, email) | staging |
| 8 | Run the website locally against staging | your computer + staging |
| 9 | Sign-in, invite links and couple isolation test | staging |

Later steps cover storage, Edge Functions, Telegram, the extension and Google Calendar, using [PHASE-5.md](PHASE-5.md#staging-checklist-phases-15).

## Local route (no staging project)

1. Run the **v2** export below (step 1) in production's SQL Editor and save the CSV as `prod.export.csv` in the repo folder. `*.export.csv` is git-ignored and never committed.
2. Generate a production-shaped baseline with synthetic data:
   ```bash
   mkdir -p supabase/tests/local
   ```
   ```bash
   node scripts/baseline-from-export.mjs prod.export.csv > supabase/tests/local/prod_baseline.sql
   ```
3. Apply all migrations on top of it:
   ```bash
   BASELINE=supabase/tests/local/prod_baseline.sql SQL_TESTS=none npm run test:db
   ```
   **When it works**, you'll see every migration listed and `Migrations applied`.

`npm run test:baseline` proves the converter is faithful: export → rebuild → export again gives an identical schema, including triggers, function code, policies and grants.

## 1. Export production's schema and policies

1. Open [supabase.com/dashboard](https://supabase.com/dashboard) and choose the **production** project (URL contains `xobbrvxbbbdokvgfvsga`).
2. Left menu → **SQL Editor** → **New query**.
3. Paste the whole of `supabase/admin/export_live_schema.sql` (**v2**: the first result row says `export | version | 2`). It's a single `SELECT` with no `insert`, `update`, `delete`, `alter`, `drop` or `create`. It's tested to run inside a read-only transaction. v2 adds exact column types, the code of your own database functions and triggers (including any "create a profile on sign-up" trigger), enums, views and row counts for every table. It doesn't add row contents.
4. Click **Run**.

**What you should see:** a results table with four columns: `section`, `kind`, `name`, `detail`. Roughly:
- `table` rows for `songs`, `diary_entries`, `memories`, `monthly_videos` (plus any other tables you created), each with `rls=true` or `rls=false`
- several `column`, `constraint` and `index` rows
- `policy` rows such as `public.songs · <policy name>`, and `storage.objects · …`
- `grant` rows for `anon` and `authenticated`
- a `bucket` row for `memory-images`
- `rows` rows with a count for each of the four tables
- `objects` rows with a file count per bucket

5. Click **Export → Download CSV** (above the results) and send me the file, or paste the rows. It contains names, settings and counts only: no diary text, songs, photos, emails or keys.

**If it fails:**
- `relation "public.songs" does not exist`: one of the four tables has a different name. Tell me the table names you see under **Table Editor**.
- `permission denied`: you're in a read-only SQL role; use the default `postgres` role in the editor's role picker.
