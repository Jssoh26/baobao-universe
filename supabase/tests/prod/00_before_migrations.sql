-- Runs on the production-shaped baseline BEFORE the migrations.
-- 1. Production's diary has visibility public/private; the export only gives
--    counts, so one of the three legacy entries is made private here to prove
--    the migrations keep private entries private.
-- 2. Snapshot every legacy record and storage object for comparison afterwards.
\set ON_ERROR_STOP on
update public.diary_entries set visibility = 'private', note = 'LEGACY PRIVATE'
 where id = (select id from public.diary_entries order by entry_date, id limit 1);
update public.diary_entries set note = 'LEGACY PUBLIC ' || left(id::text, 8) where visibility = 'public';

create schema snap;
create table snap.content as
  select 'songs' as tbl, id, to_jsonb(t) as row from public.songs t
  union all select 'memories', id, to_jsonb(t) from public.memories t
  union all select 'monthly_videos', id, to_jsonb(t) from public.monthly_videos t
  union all select 'diary_entries', id, to_jsonb(t) from public.diary_entries t;
create table snap.objects as select bucket_id, name from storage.objects;
grant usage on schema snap to authenticated;
grant select on all tables in schema snap to authenticated;
