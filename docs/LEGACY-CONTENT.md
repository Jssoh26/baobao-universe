# Moving existing content into your first couple space

Nothing is deleted. After the Phase 1 migrations, existing songs, diary entries, memories and videos have `couple_id = NULL`. They are **hidden from the website** (but kept) until an administrator assigns them to a couple.

Do every step on a **staging copy first** (a second Supabase project, or a branch database), then repeat on production.

## 1. Export the live schema and policies

In the Supabase dashboard, open **SQL Editor** and run the query below. Save the result and share it before applying the migrations to production, so they can be checked against the real tables.

```sql
select 'column' as kind, table_name as name, column_name || ' ' || data_type
       || case when is_nullable = 'NO' then ' not null' else '' end
       || coalesce(' default ' || column_default, '') as detail
  from information_schema.columns
 where table_schema = 'public'
   and table_name in ('songs', 'diary_entries', 'memories', 'monthly_videos')
union all
select 'policy', schemaname || '.' || tablename || ' · ' || policyname,
       cmd || ' to ' || array_to_string(roles, ',') || ' using (' || coalesce(qual, '') || ') check (' || coalesce(with_check, '') || ')'
  from pg_policies
 where schemaname in ('public', 'storage')
union all
select 'bucket', id, 'public=' || public from storage.buckets
union all
select 'rows', 'songs', count(*)::text from public.songs
union all select 'rows', 'diary_entries', count(*)::text from public.diary_entries
union all select 'rows', 'memories', count(*)::text from public.memories
union all select 'rows', 'monthly_videos', count(*)::text from public.monthly_videos
order by 1, 2;
```

The Supabase CLI works too: `supabase db dump --schema-only -f live-schema.sql`.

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

```sql
-- Dry run: shows how many rows would move. Changes nothing.
select * from public.admin_assign_legacy_content('<couple_id>');

-- Assign. Existing diary entries stay SHARED. With no author they are
-- labelled "Written together (before accounts)" and both of you can edit them.
select * from public.admin_assign_legacy_content('<couple_id>', null, false);

-- OR, if one person wrote every old diary entry, attribute them to that person:
-- select * from public.admin_assign_legacy_content('<couple_id>', '<user_id>', false);
```

To attribute only some entries, update them individually after assigning. For example:

```sql
update public.diary_entries set author_id = '<user_id>' where id in ('…', '…');
```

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
