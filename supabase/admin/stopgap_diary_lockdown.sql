-- STOPGAP · Block anonymous (and signed-in API) access to the diary.
-- For the CURRENT production database, before the full migration.
--
-- What it changes: ONLY the table privileges of the API roles `anon` and
-- `authenticated` on public.diary_entries. It does not touch any diary row,
-- the diary's existing policies, Songs, Memories, Monthly Videos or Storage.
-- The dashboard (Table Editor, SQL Editor) keeps full access.
--
-- Undo: supabase/admin/stopgap_diary_rollback.sql
-- Safe to run twice. Runs as one transaction: if any check fails, nothing changes.

begin;

do $$
begin
  if to_regclass('public.diary_entries') is null then
    raise exception 'STOPPED: public.diary_entries not found. Is this the Baobao Universe production project?';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'diary_entries' and column_name = 'author_id') then
    raise exception 'STOPPED: this database already has the full migration (diary_entries.author_id). The stopgap is not needed.';
  end if;
end;
$$;

-- Fingerprint of every diary row, to prove none changed.
create temporary table stopgap_before on commit drop as
  select count(*) as n, md5(coalesce(string_agg(to_jsonb(d)::text, '|' order by d.id), '')) as fp
    from public.diary_entries d;
create temporary table stopgap_other_privileges on commit drop as
  select t.name, r.role, p.privilege, has_table_privilege(r.role, format('public.%I', t.name), p.privilege) as allowed
    from unnest(array['songs', 'memories', 'monthly_videos']) as t(name),
         unnest(array['anon', 'authenticated']) as r(role),
         unnest(array['select', 'insert', 'update', 'delete']) as p(privilege);

revoke all on table public.diary_entries from anon, authenticated;

do $$
declare
  v_role text;
  v_priv text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    foreach v_priv in array array['select', 'insert', 'update', 'delete', 'truncate'] loop
      if has_table_privilege(v_role, 'public.diary_entries', v_priv) then
        raise exception 'STOPPED: % still has % on diary_entries (granted through PUBLIC or another role). Nothing was changed.', v_role, v_priv;
      end if;
    end loop;
  end loop;
  if (select n from stopgap_before) <> (select count(*) from public.diary_entries)
     or (select fp from stopgap_before) <> (select md5(coalesce(string_agg(to_jsonb(d)::text, '|' order by d.id), '')) from public.diary_entries d) then
    raise exception 'STOPPED: diary rows differ. Nothing was changed.';
  end if;
  if exists (select 1 from stopgap_other_privileges o
              where o.allowed <> has_table_privilege(o.role, format('public.%I', o.name), o.privilege)) then
    raise exception 'STOPPED: privileges on songs/memories/monthly_videos would change. Nothing was changed.';
  end if;
  raise notice 'Diary locked: anon and authenticated have no access; % diary rows unchanged.', (select n from stopgap_before);
end;
$$;

commit;
