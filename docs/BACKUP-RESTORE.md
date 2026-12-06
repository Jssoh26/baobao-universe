# Backup and restore (before the cutover, and undoing it)

This is the backup for [LAUNCH-PLAN.md](LAUNCH-PLAN.md) step 3, and the way back if you need production exactly as it was before the cutover (Part D).

**What's tested:** [`supabase/tests/prod/backup_restore.sh`](../supabase/tests/prod/backup_restore.sh) (`npm run test:backup-restore`) runs every command below on a production-shaped copy with synthetic data and the diary stopgap applied:

1. back up
2. run the full cutover on top (migrations, accounts, a couple, legacy content assigned)
3. restore in place
4. run the cutover again
5. restore into an empty database, as a new project would be

After both restores, the manifest is identical to the backup's:

- the diary lockdown: `anon` and `authenticated` have no diary access
- all 28 content records, with matching fingerprints
- the 2 storage references and the storage policies
- the sign-up trigger
- every table, function, policy and privilege

A control run shows the manifest catches a restore that skips `extras.sql`: a new project's default grants would reopen the diary.

**Tested on real Supabase (December 2026):**
- a backup of production, restored in place into the local Supabase stack on Windows
- the manifest was identical to production's: diary lockdown, all 28 records, storage references and policies, sign-up trigger, every privilege
- that rehearsal found three differences from plain Postgres, all fixed and now covered by the tests:
  - buckets can't be deleted with SQL
  - Supabase's own default privileges can't be restored
  - `extras.sql` must not depend on the search path

Restoring into a brand-new hosted project is only tested locally.

## The backup set

Keep it out of git. `backups/` is git-ignored. Because it holds your content, don't upload it anywhere public.

| File | What it holds | Made by |
| --- | --- | --- |
| `public.dump` | every table, row, function, trigger, policy and grant in `public` | `pg_dump` |
| `storage.sql` | the storage bucket and file *records* (not the files) | `pg_dump` |
| `extras.sql` | what a `public` dump leaves out: the sign-up trigger on `auth.users`, event triggers, storage policies, and the **exact** privileges (this is what keeps the diary locked after a restore) | [`backup_extras.sql`](../supabase/admin/backup_extras.sql), read-only |
| `manifest.txt` | counts, fingerprints, privileges, policies, triggers and storage references, used to check a restore | [`backup_manifest.sql`](../supabase/admin/backup_manifest.sql), read-only |
| the files themselves | the 2 images in `memory-images/uploads/` | download in the dashboard: Storage → `memory-images` |

Accounts (`auth.users`) aren't in the set. Production has none before the cutover.

## Take the backup (Windows, read-only on production)

Everything runs inside a throwaway `postgres:17` container, so you don't install Postgres tools. The container can only see your repository folder.

1. In the dashboard, open **Connect** and copy the **Session pooler** connection string. It looks like `postgresql://postgres.xobbrvxbbbdokvgfvsga:[YOUR-PASSWORD]@aws-0-….pooler.supabase.com:5432/postgres`.

2. In PowerShell, in the repository folder, open a shell inside the container:
   ```powershell
   docker run -it --rm -v "${PWD}:/work" -w /work postgres:17 bash
   ```
   **Works when** the prompt changes to something like `root@3f2a…:/work#`.

3. Inside that container, enter the password. It isn't shown or saved anywhere:
   ```bash
   read -s -p "Database password: " PGPASSWORD; export PGPASSWORD; echo
   ```

4. Set the connection string **without** the password. Replace the `…` with the host from step 1:
   ```bash
   export DB="postgresql://postgres.xobbrvxbbbdokvgfvsga@aws-0-….pooler.supabase.com:5432/postgres"
   ```

5. Confirm the target:
   ```bash
   psql "$DB" -XAtc "select current_database(), (select count(*) from public.songs)"
   ```
   **Must print** `postgres|21`. Stop if it doesn't.

6. Create the backup folder:
   ```bash
   B=backups/$(date +%F); mkdir -p $B
   ```

7. Dump the `public` schema:
   ```bash
   pg_dump "$DB" --format=custom --schema=public --no-owner -f $B/public.dump
   ```

8. Dump the storage records:
   ```bash
   pg_dump "$DB" --data-only --table=storage.buckets --table=storage.objects --column-inserts --on-conflict-do-nothing -f $B/storage.sql
   ```

9. Generate the extras:
   ```bash
   psql "$DB" -X -At -v ON_ERROR_STOP=1 -f supabase/admin/backup_extras.sql > $B/extras.sql
   ```

10. Write the manifest:
    ```bash
    psql "$DB" -X -At -F '|' -v ON_ERROR_STOP=1 -f supabase/admin/backup_manifest.sql > $B/manifest.txt
    ```

11. **Check it:**
    ```bash
    grep -E 'diary_entries · (anon|authenticated)|^table\|(songs|memories|monthly_videos|diary_entries)\||^objects' $B/manifest.txt
    ```
    **Expect:**
    - `privileges|diary_entries · anon|(none)` and the same for `authenticated`
    - `rows=21`, `rows=2`, `rows=2` and `rows=3` (28 in total)
    - `objects|memory-images|2 files; …`

    `extras.sql` should contain `revoke all on table public.diary_entries` and no `grant … on table public.diary_entries to anon`.

12. Also download the two images from Storage → `memory-images` → `uploads/`, and keep them next to the backup.

13. Leave the container:
    ```bash
    exit
    ```

## Restore

### A. In place: undo a failed cutover

This puts `public` back exactly as it was in the backup. Accounts and files made during the cutover stay. Before you start, delete those accounts in Authentication → Users.

Open the container (steps 2–5 above). Then, with the backup folder in `B`:

1. **Destructive.** Drop `public` and the cutover's migration history. It refuses to run without the confirmation:
   ```bash
   PGOPTIONS="-c baobao.restore_confirm=I-have-a-verified-backup" psql "$DB" -X -v ON_ERROR_STOP=1 -f supabase/admin/restore_prepare.sql
   ```
   **Expect** `COMMIT`. Without the confirmation it stops with `STOPPED: confirmation missing. Nothing was changed.` The cutover's private `couple-media` bucket stays: Supabase only lets you delete buckets in Storage, not with SQL. It's private and unused by the old site; delete it in Storage if you like.

2. List what to restore: everything except the `public` schema itself, which already exists, and Supabase's own default-privilege settings, which only Supabase can set (`restore_prepare.sql` already sets the standard ones):
   ```bash
   pg_restore -l $B/public.dump | grep -vE ' (SCHEMA - public|COMMENT - SCHEMA public|ACL - SCHEMA public|DEFAULT ACL) ' > $B/restore.list
   ```

3. Restore the dump:
   ```bash
   pg_restore --no-owner --exit-on-error -L $B/restore.list -d "$DB" $B/public.dump
   ```

4. Restore the storage records and extras:
   ```bash
   psql "$DB" -X -q -v ON_ERROR_STOP=1 -f $B/storage.sql -f $B/extras.sql
   ```
   A notice about an event trigger that "does not exist, skipping" is normal. If one says it *could not recreate* an event trigger, check Database → Event Triggers in the dashboard.

5. **Compare:**
   ```bash
   psql "$DB" -X -At -F '|' -f supabase/admin/backup_manifest.sql | diff <(grep -vE '^info\||^bucket\|couple-media\|' $B/manifest.txt) <(grep -vE '^info\||^bucket\|couple-media\|') && echo IDENTICAL
   ```
   **Works when** it prints `IDENTICAL`. Any other output lists exactly what differs: send it to me.

### B. Into a new, empty project

Use the same steps without step 1: restore list, `pg_restore`, then `storage.sql` and `extras.sql`, then compare. Upload the downloaded images to the same paths in `memory-images`.

The new project has a different URL and key, so the site needs `supabase.js` updated.

## Rehearse the restore on your local stack

Once `npx supabase start` runs (see [LAUNCH-PLAN.md Part B](LAUNCH-PLAN.md#part-b-rehearsal-on-your-computer-no-production-changes)), you can restore a real production backup into it, without touching production. Inside the container (step 2 above), set:

```bash
export DB="postgresql://postgres:postgres@host.docker.internal:54322/postgres"
```

Then run restore steps 1–5. Afterwards, `npx supabase db reset` returns the local stack to the migrations.
