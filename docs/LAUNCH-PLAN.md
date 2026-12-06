# Launch plan: full migration to production (no free Supabase slot)

> **Launched on 6 December 2026.** Backup taken, all 10 migrations applied, site published, Person 1's space created and the 28 legacy records assigned (3 diary entries attributed to Person 1, all shared). Telegram bot and reminders deployed and tested on 6 December (`telegram-webhook`, `send-reminders`, reminder schedule in pg_cron with its secret in Vault). Xiaobaobao pet sync live on 6 December: `pet-sync` deployed, extension 2.1.0 installed fresh and linked, syncing both ways. Still to do: Person 2 joins with an invite link, sign-ups are turned off, the group link once Person 2 has joined, and the other after-launch items (Google Calendar, storage).

Both free project slots are in use, so there's no hosted staging project. This plan keeps production untouched until a short, planned cutover, and rehearses everything before it:

- **Real Supabase locally:** the CLI's local stack runs Auth, the database API, Storage and Edge Functions on your computer, for free.
- **Production's exact schema:** the tests here run the migrations on a rebuild of production's schema from your export.

> **Alternative:** if you can free a slot (for example by deleting or pausing a project you don't need; check that a paused project no longer counts), create `baobao-universe-staging` and use [STAGING-RUNBOOK.md](STAGING-RUNBOOK.md) instead of Part B. Parts A, C and D stay the same.

## Part A: decisions before launch (no changes)

| Decision | Status |
| --- | --- |
| The 3 old diary entries | **Keep** (decided). All 3 were written by Person 1, who creates the space; they're attributed to Person 1's account in step 9 |
| Keep or remove the unused `pairing_requests` table | **Remove** (decided). Migration `20261208090000` does it, and stops if the table has any rows |
| Apply the [diary stopgap](STOPGAP-DIARY.md) now | **Done** and verified |
| Maintenance window (about 30 minutes; Person 2 can join later) | **Done** (6 December 2026) |
| Allow new sign-ups after you've both joined | **Turn off** (decided), Auth → Providers → Email, in step 10 |

## Part B: rehearsal on your computer (no production changes)

Needs [Docker Desktop](https://docs.docker.com/desktop/), the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started), Node 20+, and this branch checked out.

1. **Production-shaped checks.** Put the export at `supabase/tests/local/prod.export.csv` (git-ignored), then:
   ```bash
   npm install
   ```
   ```bash
   npm test
   ```
   **Works when:** every suite prints `PASS`, including `production shape … 41` and `Stopgap tests passed`. This uses a plain local Postgres. The commands are in [SETUP.md](SETUP.md#database-tests-no-supabase-needed).
2. **Real Supabase stack:** the repository includes `supabase/config.toml`, so there's no `supabase init`.
   **Windows:** first run `$env:NoDefaultCurrentDirectoryInExePath = "1"` in the same PowerShell window. Without it, `npx supabase …` run from the repository folder finds the site's own `supabase.js` instead of the CLI and opens it in your editor, and the command prints nothing. The setting lasts until you close the window. The tested CLI version is `npx supabase@2.122.1`.
   ```bash
   npx supabase start
   ```
   **Works when** it prints `API URL: http://127.0.0.1:54321` and a publishable key, and every migration is applied with no error. The first migration creates the legacy tables in production's shape, so a fresh stack takes the same path as production.
3. **Real sign-in rehearsal:** the config already allows `http://127.0.0.1:3000`. Serve the site:
   ```bash
   npx http-server -p 3000 -a 127.0.0.1 -c-1
   ```
   Open `http://127.0.0.1:3000/?backend=local&key=<the publishable key from npx supabase status>`.
   - A yellow **Local backend** badge confirms you're not on production. A red **Production backend** badge means the key is missing.
   - Invite links carry the local backend, so your partner's private window also stays local.
   - Email confirmation is off locally. Any emails go to the local inbox at `http://127.0.0.1:54324`.
4. **Run the Phase 1 flow:**
   - create two accounts, a space and an invite link; join with the second account
   - a third account can't reuse the link
   - a diary entry is private by default; sharing it makes it visible to the partner
   - a second couple sees nothing of yours
5. **Optional, Edge Functions locally:**
   ```bash
   npx supabase functions serve --env-file supabase/functions/.env --no-verify-jwt
   ```
   Then try Pet and Calendar. Google needs a real OAuth client; the redirect URI for local is `http://127.0.0.1:54321/functions/v1/google-calendar/callback`.
6. **Optional, restore rehearsal:** restore a real backup into the local stack ([BACKUP-RESTORE.md](BACKUP-RESTORE.md#rehearse-the-restore-on-your-local-stack)).
7. **Stop:**
   ```bash
   npx supabase stop
   ```
   Nothing here touches the hosted projects.

## Part C: production cutover

Every command that changes production is in **bold** and comes after a check that the CLI is linked to the right project.

**T-1 day**
1. Merge-ready pull request from `claude/compassionate-mccarthy-g82jnl` into `main`, reviewed but **not merged**.
2. Production Auth settings (they don't affect the current site):
   - Authentication → URL Configuration: **Site URL** `https://jssoh26.github.io/baobao-universe/`, plus the same in **Redirect URLs**.
   - Providers → Email: **Confirm email** on.

**Cutover (window)**

3. **Back up:** follow [BACKUP-RESTORE.md](BACKUP-RESTORE.md#take-the-backup-windows-read-only-on-production). It's read-only on production.
   **Works when** the manifest check shows the diary locked (`(none)`), 28 content records and `memory-images|2 files`, and the two images are downloaded. Then link the CLI:
   ```bash
   supabase link --project-ref xobbrvxbbbdokvgfvsga
   ```
4. **Confirm the target, then dry run:**
   ```bash
   cat supabase/.temp/project-ref
   ```
   ```bash
   npx supabase@2.122.1 migration list --linked
   ```
   **Expect** 10 local migrations (from `20261201000000` to `20261208090000`) and none on Remote.
   ```bash
   npx supabase@2.122.1 db push --linked --dry-run
   ```
   **Expect** it to list exactly those 10 files, with no errors.
5. **Apply:**
   ```bash
   npx supabase@2.122.1 db push --linked
   ```
   **Expect** each migration listed as applied, then `Finished supabase db push.` Each file runs in its own transaction. If one fails, stop there and send me the error. The current site keeps working until the content migration (`20261202090100`) applies.
6. **Publish the new site immediately:** merge the pull request. GitHub Pages redeploys in about a minute. Between steps 5 and 6 the old site shows errors; that's expected.
7. **Verify:**
   - Run `bash supabase/admin/stopgap_probe.sh`: all diary lines **BLOCKED**. `songs: read` now also shows **BLOCKED**, which is expected: everything is private after the migration.
   - In the SQL Editor, run `supabase/admin/export_live_schema.sql` and keep the CSV. Then on your computer, compare it with the rehearsal: `npm run test:prod-shape` uses the pre-launch export; the new export is for our records.
8. **Your accounts:**
   - Person 1: sign up on the live site, confirm the email, then **Create our space** with *Together since*.
   - Person 1: **Our Space → Create invite link**. Person 2 opens it, signs up and joins.
   - **Or invite later:** Person 1 can finish steps 9–10 alone and invite Person 2 any day afterwards. Each link works once and expires after 3 days, so create a new one if it expires. Then either leave sign-ups on until Person 2 has joined (anyone else who signs up sees only an empty "create a space" screen), or turn them off now and back on just while Person 2 signs up.
9. **Legacy content** (SQL Editor; see [LEGACY-CONTENT.md](LEGACY-CONTENT.md#6-preview-then-assign)). Replace `PERSON_1_EMAIL` with the email Person 1 signed up with; both queries find the IDs themselves.
   - Dry run, which changes nothing:
     ```sql
     select * from public.admin_assign_legacy_content(
       (select m.couple_id from public.couple_members m join auth.users u on u.id = m.user_id where u.email = 'PERSON_1_EMAIL'),
       (select id from auth.users where email = 'PERSON_1_EMAIL'));
     ```
     **Expect** `songs 21`, `memories 2`, `monthly_videos 2` and `diary_entries 3` waiting to be assigned. If it says `Couple <NULL> does not exist.`, the email didn't match an account in a space: nothing changed, so check the email.
   - Assign: run the same query with `, false` added after the second lookup, before the final `);`. Everything moves to your couple, and Person 1 is recorded as the author of all 3 diary entries.
   - **Works when:** you both see the 21 songs, 2 memories and 2 videos. Person 1 sees all 3 diary entries; Person 2 sees the ones that were public (now **Shared**).
10. **Isolation spot check:**
    - Create a throwaway third account: it sees an empty "Create a space" screen and none of your content.
    - Delete it in Authentication → Users.
    - Turn **off** new sign-ups.

**After launch (separately, any day)**

11. Edge Functions and secrets: `pet-sync`, `google-calendar`, `telegram-webhook`, `send-reminders` ([TELEGRAM-SETUP.md](TELEGRAM-SETUP.md), [PHASE-5.md](PHASE-5.md#google-oauth-setup)). Until they're deployed, the Pet and Calendar pages show a "not available" message; everything else works.
12. Storage: optionally move the 2 legacy images into the private bucket ([LEGACY-CONTENT.md](LEGACY-CONTENT.md#7-legacy-memory-images)). Upload the MP3s from the repo as private tracks.
13. Extension 2.1.0: load unpacked and link from the Pet page ([PHASE-3.md](PHASE-3.md#install-or-update-the-extension-load-unpacked)).

## Part D: if something goes wrong

| Situation | What to do |
| --- | --- |
| `db push` stops on a migration | Earlier files stay applied; the failing file is rolled back. Don't merge the site. Send me the error. If migration `20261202090100` hasn't applied, the old site still works. |
| Migrations applied, but the new site is broken | Leave the database as it is (it's secure) and fix forward. The old site can't safely run on the new schema. |
| You need production back exactly as before | Revert the site's merge, delete the accounts made during the cutover, then follow [BACKUP-RESTORE.md → In place](BACKUP-RESTORE.md#a-in-place-undo-a-failed-cutover). The manifest comparison must print `IDENTICAL`. Tested locally, including the diary lockdown, the 28 records and the storage references. |

## What's been verified, and what hasn't

- **Verified locally:**
  - every migration on a rebuild of production's schema (synthetic data) and on an empty database
  - the 41 production-shape checks
  - the stopgap, and the migration on top of it
  - every app test suite on both database shapes
  - backup, then the cutover, then restore in place and into an empty database (identical manifest)
  - the first migration changes nothing on production's shape
- **Verified on the real local Supabase stack (Windows, CLI 2.122.1):**
  - all migrations apply with `supabase start`
  - sign-up, creating a space, and an invite link that keeps the partner's private window on the local stack
  - joining with the link; a third account can't reuse it and sees nothing of the couple
  - diary entries private by default, visible to the partner only once shared, and not editable by the partner
  - a real production backup restored in place, with an identical manifest ([BACKUP-RESTORE.md](BACKUP-RESTORE.md))
- **Not yet verified (needs Part B steps 5–6 or the cutover):**
  - real Supabase Auth emails (confirmation is off locally) and production redirects
  - storage policies through the real Storage API
  - Edge Functions in the Supabase runtime
  - `supabase db push` against a database without migration history
