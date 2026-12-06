-- READ-ONLY. Writes the SQL needed to rebuild what a `public`-schema dump
-- does not carry, or what dropping `public` removes. Save its output as
-- extras.sql next to the dump and run it AFTER restoring the dump:
--   1. triggers on auth.users (e.g. the sign-up trigger calling public.handle_new_user)
--   2. event triggers whose function is in `public` (dropped with it), and the
--      exact grants on the `public` schema
--   3. storage.objects policies (exactly as they were)
--   4. EXACT table, column and function privileges for anon / authenticated /
--      service_role. Needed because a fresh Supabase project grants these
--      roles full access to every new table by default, which would undo
--      the diary lockdown after a plain restore.
--
--   psql "$DB_URL" -X -At -f supabase/admin/backup_extras.sql > extras.sql

with api_roles as (select unnest(array['anon', 'authenticated', 'service_role']) as role),
public_tables as (
  select c.oid, c.relname, c.relacl,
         case c.relkind when 'S' then 'sequence' else 'table' end as kind from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'S')
),
public_functions as (
  select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind in ('f', 'p')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
)
select stmt from (
  select 0 as ord, '' as k, '-- extras generated ' || now()::text || E'\nset check_function_bodies = off;\n-- Names below are written as seen from this search path.\nset search_path = ' || current_setting('search_path') || ';' as stmt
  union all
  -- 1. Triggers on auth.users: drop any that exist at restore time, then
  --    recreate exactly the ones that existed at backup time.
  select 1, '', $d$do $do$
declare t record;
begin
  for t in select tgname from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal loop
    execute format('drop trigger %I on auth.users', t.tgname);
  end loop;
end
$do$;$d$
  union all
  select 1, tg.tgname, pg_get_triggerdef(tg.oid) || ';'
    from pg_trigger tg where tg.tgrelid = 'auth.users'::regclass and not tg.tgisinternal
  union all
  -- 2. Event triggers (may need elevated rights; reported, not fatal)
  select 2, e.evtname, format($f$do $do$
begin
  execute %L;
  execute %L;%s
exception when insufficient_privilege then
  raise notice 'Could not recreate event trigger %s (needs elevated rights): re-enable it in the dashboard if it is missing.';
end
$do$;$f$,
      format('drop event trigger if exists %I', e.evtname),
      format('create event trigger %I on %s%s execute function %s()', e.evtname, e.evtevent,
             case when e.evttags is not null
                  then ' when tag in (' || (select string_agg(quote_literal(t), ', ') from unnest(e.evttags) t) || ')' else '' end,
             (select quote_ident(n.nspname) || '.' || quote_ident(p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.oid = e.evtfoid)),
      case when e.evtenabled = 'D' then E'\n  ' || format('execute %L;', format('alter event trigger %I disable', e.evtname)) else '' end,
      e.evtname)
    from pg_event_trigger e
    join pg_proc ep on ep.oid = e.evtfoid join pg_namespace en on en.oid = ep.pronamespace
   where en.nspname = 'public'  -- Supabase's own event triggers aren't touched by a restore
  union all
  -- 2b. Exact grants on the public schema itself.
  select 2, 'zz-schema', 'revoke usage on schema public from public, postgres, anon, authenticated, service_role;'
         || coalesce((select string_agg(format(E'\ngrant %s on schema public to %s;', a.privilege_type,
                                               case when a.grantee = 0 then 'public' else quote_ident(a.grantee::regrole::text) end), '' order by a.n)  -- original order
                        from pg_namespace n, aclexplode(n.nspacl) with ordinality a(grantor, grantee, privilege_type, is_grantable, n)
                       where n.nspname = 'public' and a.grantee <> n.nspowner), '')
  union all
  -- 3. Storage policies: drop all, then recreate the ones from backup time.
  select 3, '', $d$do $do$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' loop
    execute format('drop policy %I on storage.objects', p.policyname);
  end loop;
end
$do$;$d$
  union all
  select 3, policyname,
         format('create policy %I on storage.objects as %s for %s to %s', policyname, lower(permissive), lower(cmd), array_to_string(roles, ', '))
         || coalesce(' using (' || qual || ')', '') || coalesce(' with check (' || with_check || ')', '') || ';'
    from pg_policies where schemaname = 'storage' and tablename = 'objects'
  union all
  -- 4a. Table privileges: reset, then grant exactly what exists now. Read
  --     from the catalog ACLs (not information_schema, which hides grants
  --     made by roles the current user isn't a member of).
  select 4, t.relname, format('revoke all on %s public.%I from anon, authenticated, service_role;', t.kind, t.relname)
    from public_tables t
  union all
  select 5, t.relname || a.grantee::regrole::text,
         format('grant %s on %s public.%I to %I;', string_agg(a.privilege_type, ', ' order by a.privilege_type), t.kind, t.relname, a.grantee::regrole::text)
    from public_tables t, aclexplode(t.relacl) a
   where a.grantee <> 0 and a.grantee::regrole::text in (select role from api_roles)
   group by t.relname, t.kind, a.grantee
  union all
  -- 4b. Column privileges.
  select 6, t.relname || a.grantee::regrole::text || a.privilege_type,
         format('grant %s (%s) on public.%I to %I;', a.privilege_type,
                string_agg(quote_ident(att.attname), ', ' order by att.attname), t.relname, a.grantee::regrole::text)
    from public_tables t
    join pg_attribute att on att.attrelid = t.oid and att.attnum > 0 and not att.attisdropped and att.attacl is not null
    cross join lateral aclexplode(att.attacl) a
   where a.grantee <> 0 and a.grantee::regrole::text in (select role from api_roles)
   group by t.relname, a.grantee, a.privilege_type
  union all
  -- 4c. Function privileges.
  select 7, f.oid::regprocedure::text,
         format('revoke execute on function %s from public, anon, authenticated, service_role;', f.oid::regprocedure)
         || coalesce((select string_agg(format(E'\ngrant execute on function %s to %s;', f.oid::regprocedure,
                                                case when a.grantee = 0 then 'public' else quote_ident(a.grantee::regrole::text) end), '')
                        from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where p.oid = f.oid and a.privilege_type = 'EXECUTE'
                         and (a.grantee = 0 or a.grantee::regrole::text in (select role from api_roles))), '')
    from public_functions f
) s
order by ord, k;
