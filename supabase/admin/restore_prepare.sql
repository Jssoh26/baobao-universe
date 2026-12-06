-- DESTRUCTIVE. Prepares an IN-PLACE restore (e.g. undoing a failed cutover):
-- drops the whole `public` schema and the migration history, so a verified
-- backup can be restored on top. Accounts (auth.users), storage files and
-- buckets are not touched (the cutover's private `couple-media` bucket stays).
--
-- It refuses to run unless the session carries an explicit confirmation:
--   PGOPTIONS="-c baobao.restore_confirm=I-have-a-verified-backup" psql "$DB_URL" -f supabase/admin/restore_prepare.sql
-- Then: pg_restore the dump, run extras.sql, and compare the manifest
-- (docs/BACKUP-RESTORE.md).

begin;

do $$
begin
  if current_setting('baobao.restore_confirm', true) is distinct from 'I-have-a-verified-backup' then
    raise exception 'STOPPED: confirmation missing. Nothing was changed. See docs/BACKUP-RESTORE.md.';
  end if;
  if to_regclass('public.diary_entries') is null then
    raise exception 'STOPPED: public.diary_entries not found. Is this the Baobao Universe project? Nothing was changed.';
  end if;
end;
$$;

set local client_min_messages = warning;  -- skip the long list of dropped objects
drop schema public cascade;
-- Recreated exactly as Postgres and Supabase set it up: owned by the
-- database owner, usable by everyone, plus Supabase's default grants for
-- new tables, sequences and functions.
create schema public authorization pg_database_owner;
grant usage on schema public to public;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- The private `couple-media` bucket the cutover adds is left in place:
-- Supabase only allows deleting buckets through the Storage API. It's private
-- and the old site doesn't use it. Delete it in Storage if you like (after
-- downloading any files in it).
do $$
begin
  if exists (select 1 from storage.buckets where id = 'couple-media') then
    raise notice 'Bucket couple-media kept (buckets can only be deleted in Storage). It is private and unused by the old site.';
  end if;
end;
$$;

-- Forget the cutover's migrations so they can be applied again later.
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    delete from supabase_migrations.schema_migrations where version >= '20261201000000';
  end if;
end;
$$;

commit;
