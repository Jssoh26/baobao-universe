# Migrations against production's real schema

Source: the v2 schema export of the live project (December 2026). It holds structure, policy and row counts only, and is kept out of git in `supabase/tests/local/prod.export.csv`. Both hosted Supabase projects were left untouched.

## What production already had

| Object | In production | How the migrations handle it |
| --- | --- | --- |
| `profiles (id, display_name, email, avatar_url, created_at)` + sign-up trigger `on_auth_user_created` → `handle_new_user()`, which inserts `display_name = ''` when no name is given | Unused (0 rows) | **Adopted.** Adds `avatar_emoji` and `updated_at`. `display_name` may be empty until set; a trigger trims it, caps it at 40 characters and stores blank as NULL, so the existing sign-up trigger can't fail. Partners can read each other's names but **not** `email`. The sign-up trigger itself is unchanged. |
| `couples (id, created_by NOT NULL, created_at)` | Unused | **Adopted.** Adds `name`, `timezone`, `together_since`, `updated_at`. `created_by` becomes nullable with `ON DELETE SET NULL`, so deleting an account isn't blocked. |
| `couple_members (couple_id, user_id, joined_at)`, key `(couple_id, user_id)`, `UNIQUE (user_id)` | Unused | **Adopted as is.** It already matches (one couple per person). |
| `pairing_requests` | Unused, RLS on, no policies | **Removed** (your decision) by `20261208090000_remove_pairing_requests.sql`, which stops if the table has any rows. The app uses invite links instead. |
| `songs`, `memories`, `monthly_videos` with `couple_id`, `created_by` | 21 / 2 / 2 rows, none linked | **Adopted.** `created_by` links become `ON DELETE SET NULL`. Content is unchanged apart from `couple_id` when assigned. |
| `diary_entries` with `user_id` (author), `visibility` (`public`/`private`), `couple_id` | 3 rows, no authors | **Adopted.** `user_id` is renamed `author_id`, and `visibility` becomes `is_shared` (public → shared, private → private). A read-only `visibility` column stays for compatibility. |
| Policies granting the anon role access to content tables and memory uploads | Active | **Replaced** by couple-scoped rules; anonymous access ends. |
| `rls_auto_enable()` event-trigger function | Present | Compatible. New tables get row-level security anyway. |

## Legacy diary privacy

- **Shared (`public`) legacy entries:** both partners see them after assignment and, while the author is unknown, both may edit them, as agreed in Phase 1.
- **Private legacy entries with an unknown author:** hidden from **both** partners, and can't be edited or deleted from the app, until someone is recorded as the author. After that, only the author sees them.
- **Your decision is still open:** who wrote the old entries. Until then, nothing is attributed. The assignment dry run reports how many private entries are waiting.

## Assigning the 28 records to your first couple

After you both sign up and create or join your couple space, the dry run (`admin_assign_legacy_content('<couple_id>')`) reports songs 21, memories 2, monthly_videos 2, diary_entries 3, plus how many of those diary entries are private with no author. The real run moves all 28 to the couple without naming any creator or author. See [LEGACY-CONTENT.md](LEGACY-CONTENT.md#6-preview-then-assign).

## How this was verified (locally)

1. `scripts/baseline-from-export.mjs` rebuilt production's schema from the export: tables, constraints, indexes, policies, grants, the sign-up trigger and its function, buckets, and row and file counts. It fills it with **synthetic rows only**. Exporting the rebuild gives exactly the production export (extensions aside).
2. `npm run test:prod-shape` (41 checks) applies every migration to that database. Before migrating, one of the three diary entries is made private, since the export has counts only. It then checks:
   - all 28 records and both storage files survive
   - each diary entry keeps its text, mood, date, author and visibility
   - anonymous reads, deletes and uploads are refused
   - sign-ups through the existing trigger work with blank, missing and over-long names
   - invite links work once
   - two couples and a person without a couple are isolated
   - partners can't read the email column; `pairing_requests` is removed
   - the dry run reports 21/2/2/3 with 1 private; assignment moves all 28 without naming anyone
   - the private legacy entry stays hidden from both partners until attributed, then only its author sees it
   - deleting an account keeps the content it created
3. The Telegram, pet, calendar and all browser test suites also pass on the production-shaped database, with users signing up through the real trigger.
