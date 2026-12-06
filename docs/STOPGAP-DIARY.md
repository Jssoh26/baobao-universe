# Production stopgap: lock the diary until the full migration

**Status: superseded by the full migration (6 December 2026); the diary is now private per couple. Before that: applied to production and verified (both diary privilege rows `(none)`, 3 entries intact, fingerprint unchanged).** The backup and restore ([BACKUP-RESTORE.md](BACKUP-RESTORE.md)) preserves it.

## What it does

It removes the API roles' table privileges on `public.diary_entries`. `anon` is the public key the site uses; `authenticated` is anyone who signs up through Supabase Auth. Nothing else changes:

- every diary row stays exactly as it is
- the diary's four existing policies stay in place
- Songs, Memories, Monthly Videos and Storage are untouched
- the Supabase dashboard (Table Editor, SQL Editor) keeps full access, so you can still read the diary there

| File | Purpose |
| --- | --- |
| [`supabase/admin/stopgap_diary_lockdown.sql`](../supabase/admin/stopgap_diary_lockdown.sql) | Apply. One transaction with built-in checks: it stops and changes nothing if this isn't the expected project, if the full migration is already applied, if any diary access would remain, if a diary row differs, or if another table's privileges would change. Safe to run twice. |
| [`supabase/admin/stopgap_diary_check.sql`](../supabase/admin/stopgap_diary_check.sql) | Read-only check of privileges, diary policies, row count and a fingerprint of all diary rows. |
| [`supabase/admin/stopgap_diary_rollback.sql`](../supabase/admin/stopgap_diary_rollback.sql) | Undo. Restores exactly the privileges production had. |
| [`supabase/admin/stopgap_probe.sh`](../supabase/admin/stopgap_probe.sh) | Outside check as an anonymous visitor. Never changes data. |

## What stops working on the current site

Tested by running the exact `main` code (commit `cbc0cb1`) against a production-shaped copy:

- **Every visit:** one pop-up, *"permission denied for table diary_entries"*. Songs, Memories and Videos load once it's dismissed.
- **Diary page:** the calendar isn't drawn (an empty card), so no entries show.
- **＋ Add Entry:** saving shows the same pop-up, and nothing is saved.
- **Unchanged:** Songs (21), Memory Wall (2), Monthly Videos (2), uploading songs, memories and videos, the Memory Wall image upload.
- **The full migration still works on top:** with the stopgap applied, all migrations apply and the 41 production-shape checks pass. The stopgap doesn't need undoing before launch.

## Apply (after approval)

1. **Before:** in production's SQL Editor, run `stopgap_diary_check.sql` and keep the result. It should show `diary_entries · anon → select,insert,update,delete`, four diary policies, `count 3`, and a fingerprint.
2. On your computer, run `bash supabase/admin/stopgap_probe.sh`. Every diary line should say **OPEN**. `diary: add` shows *OPEN (HTTP 400) … null value in column "entry_date"*: the request reached the table and was refused only because the test entry is incomplete, so nothing was saved.
3. In the SQL Editor, paste and run `stopgap_diary_lockdown.sql`. Expect *Success* and the notice `Diary locked: anon and authenticated have no access; 3 diary rows unchanged.` If it says `STOPPED: …`, nothing changed; send me the message.
4. **Verify:**
   - Run `stopgap_diary_check.sql` again. Expect `diary_entries · anon → (none)` and `diary_entries · authenticated → (none)`; songs, memories and videos lines identical to step 1; the same four policies; the **same count and fingerprint**.
   - Run `bash supabase/admin/stopgap_probe.sh`. The four diary lines should say **BLOCKED (HTTP 401, permission denied)**, and `songs: read` should still say **OPEN (HTTP 200)**.
   - Open the live site: the pop-up appears, and Songs, Memories and Videos work.

## Roll back

Paste and run `stopgap_diary_rollback.sql` in the SQL Editor. Expect the notice `Diary access restored to its previous state.` Then `stopgap_diary_check.sql` matches step 1 exactly, the probe shows **OPEN** again, and the site behaves as before. Tested locally, including privileges matching the original grants exactly.

## Tests

- **`bash supabase/tests/prod/stopgap.sh`:** 14 checks on the production-shaped copy (lock, applied twice, verified, rolled back, locked again); then the full migration with its 41 checks on top; then confirmation that the stopgap refuses to run on a migrated database.
- **`node tests/web/stopgap-current-site.mjs`:** the live `main` site as an anonymous visitor, before the stopgap, after it, and after rollback.
