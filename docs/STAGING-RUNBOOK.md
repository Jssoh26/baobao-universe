# Staging runbook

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

## 1. Export production's schema and policies

1. Open [supabase.com/dashboard](https://supabase.com/dashboard) and choose the **production** project (URL contains `xobbrvxbbbdokvgfvsga`).
2. Left menu → **SQL Editor** → **New query**.
3. Paste the whole of `supabase/admin/export_live_schema.sql`. It's a single `SELECT` with no `insert`, `update`, `delete`, `alter`, `drop` or `create`.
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
