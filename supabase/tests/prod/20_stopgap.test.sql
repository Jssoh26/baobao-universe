-- Diary stopgap on the production-shaped baseline (no migrations): lock,
-- verify, roll back, verify, lock again. Uses the exact admin scripts.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
create temporary table before_state as
  select (select count(*) from public.diary_entries) as n,
         (select md5(coalesce(string_agg(to_jsonb(d)::text, '|' order by d.id), '')) from public.diary_entries d) as fp;
create temporary table before_grants as
  select table_name, grantee, privilege_type from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated');
create temporary table before_policies as
  select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies;
create temporary table before_storage as
  select (select count(*) from storage.objects) as objects, (select count(*) from storage.buckets) as buckets;

-- Today: anyone can read and write the diary.
select tests.act_as(null);
select tests.ok((select count(*) from public.diary_entries) = 3, 'before: anonymous visitors can read the diary');
reset role; select tests.clear_claims();

\i supabase/admin/stopgap_diary_lockdown.sql
\i supabase/admin/stopgap_diary_lockdown.sql

-- Locked
select tests.act_as(null);
select tests.throws($$select * from public.diary_entries$$, 'anon cannot read the diary', 'permission denied');
select tests.throws($$insert into public.diary_entries (entry_date, feeling) values (current_date, 'x')$$, 'anon cannot add entries', 'permission denied');
select tests.throws($$update public.diary_entries set note = 'x'$$, 'anon cannot edit entries', 'permission denied');
select tests.throws($$delete from public.diary_entries$$, 'anon cannot delete entries', 'permission denied');
select tests.ok((select count(*) from public.songs) = 21 and (select count(*) from public.memories) = 2 and (select count(*) from public.monthly_videos) = 2,
                'songs, memories and videos still readable by anon (outside this change)');
reset role; select tests.clear_claims();
insert into auth.users (email) values ('someone@example.test');
select tests.act_as('someone@example.test');
select tests.throws($$select * from public.diary_entries$$, 'a signed-in API user cannot read the diary either', 'permission denied');
reset role; select tests.clear_claims();

select tests.ok((select count(*) from public.diary_entries) = (select n from before_state)
                and (select md5(coalesce(string_agg(to_jsonb(d)::text, '|' order by d.id), '')) from public.diary_entries d) = (select fp from before_state),
                'every diary row is byte-identical');
select tests.ok(not exists (select * from before_policies except select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies)
                and not exists (select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies except select * from before_policies),
                'no policy anywhere changed (including the 4 diary policies)');
select tests.ok(not exists (
  select * from before_grants where table_name <> 'diary_entries'
  except select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')),
  'privileges on every other table unchanged');
select tests.ok((select objects from before_storage) = (select count(*) from storage.objects) and (select buckets from before_storage) = (select count(*) from storage.buckets),
                'storage untouched');
select tests.ok((select count(*) from public.diary_entries) = 3, 'the dashboard (postgres role) still sees all diary rows');

-- Rollback restores exactly the previous privileges.
\i supabase/admin/stopgap_diary_rollback.sql
select tests.ok(not exists (
  select * from before_grants except select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated'))
  and not exists (
  select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') except select * from before_grants),
  'rollback: privileges exactly as before');
select tests.act_as(null);
select tests.ok((select count(*) from public.diary_entries) = 3, 'rollback: the current site can read the diary again');
reset role; select tests.clear_claims();

\i supabase/admin/stopgap_diary_lockdown.sql
\echo 'PASS: diary stopgap — anon and API users blocked, rows byte-identical, other tables/policies/storage untouched, idempotent, exact rollback'
