# Moving existing content into your first couple space

Nothing is deleted. After the Phase 1 migrations, existing songs, diary entries, memories and videos have `couple_id = NULL`. They are **hidden from the website** (but kept) until an administrator assigns them to a couple.

Do every step on a **staging copy first** (a second Supabase project, or a branch database), then repeat on production.

## 1. Export the live schema and policies

Run [`supabase/admin/export_live_schema.sql`](../supabase/admin/export_live_schema.sql) in the production project's **SQL Editor** and download the result as CSV. The query is read-only: a single `SELECT` that lists structure, security settings and row *counts*, never row contents or secrets. The step-by-step version is in [STAGING-RUNBOOK.md](STAGING-RUNBOOK.md).

## 2. Back up

Use **Database → Backups**, or `supabase db dump --data-only -f live-data.sql`.

## 3. Deploy the new website and apply the migrations together

The old site uses the anon role, which the migrations lock out. Release both at the same time:

```bash
supabase link --project-ref <project-ref>
supabase db push        # applies supabase/migrations/*.sql in order
```

Then publish the branch to your static host.

## 4. Create accounts and the couple space

1. Person 1 opens the site, creates an account, then creates the couple space and sets "Together since".
2. Person 1 opens **Our Space → Create invite link** and sends the link privately.
3. Person 2 opens the link, creates an account and joins.

## 5. Find the IDs

```sql
select c.id as couple_id, c.name, u.email, m.user_id
  from public.couples c
  join public.couple_members m on m.couple_id = c.id
  join auth.users u on u.id = m.user_id;
```

## 6. Preview, then assign

Production's export (December 2026) shows 28 records to assign: **21 songs, 2 memories, 2 monthly videos and 3 diary entries**. There are no users or couples yet, so none of them has a couple, a creator or an author.

The migrations keep each diary entry's existing `visibility`:
- `public` becomes **shared**: both of you can read it, and both can edit it while its author is unknown.
- `private` stays **private**. While its author is unknown, **neither of you sees it**, because only the author may see a private entry. It stays hidden, and can't be edited or deleted from the app, until you record who wrote it.

```sql
-- Dry run: shows how many rows would move. Changes nothing.
-- Expected now: songs 21, memories 2, monthly_videos 2, diary_entries 3,
-- and "diary_entries (private, author unknown)" = how many of the 3 are private.
select * from public.admin_assign_legacy_content('<couple_id>');

-- Assign everything to your couple. Nobody is recorded as creator or author.
select * from public.admin_assign_legacy_content('<couple_id>', null, false);

-- OR, if one person wrote every old diary entry, attribute them all to that person:
-- select * from public.admin_assign_legacy_content('<couple_id>', '<user_id>', false);
```

To see which old entries are private, and attribute them one by one:

```sql
select id, entry_date, visibility from public.diary_entries where author_id is null order by entry_date;
update public.diary_entries set author_id = '<user_id>' where id in ('…', '…');
```

An attributed entry follows the normal rules: its author sees and edits it, and the partner sees it only if it's shared.

The function only runs from the SQL editor or with the service role. Signed-in users and anonymous visitors can't call it.

## 7. Legacy memory images

Old memory photos are in the **public** bucket `memory-images`, so anyone who has a link can open them. They keep working as they are. New uploads go to the private `couple-media` bucket.

To make the old photos private too (optional, recommended):

1. In **Storage → memory-images**, download the `uploads/` folder.
2. Upload the files to `couple-media/<couple_id>/memories/` (dashboard or CLI).
3. Point each memory at its private copy:
   ```sql
   update public.memories
      set storage_path = '<couple_id>/memories/' || regexp_replace(image_url, '^.*/uploads/', '')
    where couple_id = '<couple_id>' and image_url like '%/memory-images/uploads/%';
   ```
4. Check the Memory Wall, then set `memory-images` to private (or delete it).

The photos in the repo's `/images` folder and the MP3s in `/songs` are public on GitHub and on the website host. Consider moving them into `couple-media`. For the MP3s, use **Songs → ＋ Upload Song → Upload audio** (Phase 4). They then become private tracks that can be your background music, and the copies can be deleted from the repo.
