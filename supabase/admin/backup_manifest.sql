-- READ-ONLY backup manifest. Run right after taking a backup and again after
-- restoring it; the two outputs must match (lines starting with "info" are
-- informational: e.g. accounts created after the backup are not removed).
--
--   psql "$DB_URL" -X -At -F '|' -f supabase/admin/backup_manifest.sql > manifest.txt

with tables as (
  select c.oid, c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
), roles as (
  select unnest(array['anon', 'authenticated', 'service_role']) as role
)
select section, item, detail from (
  select 'table' as section, t.relname::text as item,
         'rls=' || t.relrowsecurity || '; rows=' ||
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', t.relname), false, true, '')))[1]::text as detail
    from tables t
  union all
  -- Fingerprint of every row of the content tables (diary uses the same
  -- formula as the stopgap check, so the values can be compared directly).
  select 'fingerprint', t.relname,
         (xpath('/row/fp/text()', query_to_xml(format(
            'select md5(coalesce(string_agg(to_jsonb(x)::text, %L order by x.id), %L)) as fp from public.%I x', '|', '', t.relname),
            false, true, '')))[1]::text
    from tables t where t.relname in ('songs', 'memories', 'monthly_videos', 'diary_entries')
  union all
  select 'privileges', t.relname || ' · ' || r.role,
         coalesce(nullif(concat_ws(',',
           case when has_table_privilege(r.role, t.oid, 'select') then 'select' end,
           case when has_table_privilege(r.role, t.oid, 'insert') then 'insert' end,
           case when has_table_privilege(r.role, t.oid, 'update') then 'update' end,
           case when has_table_privilege(r.role, t.oid, 'delete') then 'delete' end,
           case when has_table_privilege(r.role, t.oid, 'truncate') then 'truncate' end), ''), '(none)')
    from tables t, roles r
  union all
  select 'function', p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)) ||
         '; execute=' || coalesce(nullif(concat_ws(',',
           case when has_function_privilege('anon', p.oid, 'execute') then 'anon' end,
           case when has_function_privilege('authenticated', p.oid, 'execute') then 'authenticated' end), ''), '(none)')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind in ('f', 'p')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'policy', schemaname || '.' || tablename || ' · ' || policyname,
         permissive || ' ' || cmd || ' to ' || array_to_string(roles, ',') || ' using (' || coalesce(qual, '') || ') check (' || coalesce(with_check, '') || ')'
    from pg_policies where schemaname in ('public', 'storage')
  union all
  select 'trigger', c.relname || '.' || tg.tgname, pg_get_triggerdef(tg.oid)
    from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not tg.tgisinternal and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname = 'users'))
  union all
  select 'event_trigger', e.evtname, e.evtevent || ' → ' || e.evtfoid::regproc::text || ' enabled=' || e.evtenabled::text
    from pg_event_trigger e
  union all
  select 'schema_acl', 'public', coalesce(n.nspacl::text, '(default)') from pg_namespace n where n.nspname = 'public'
  union all
  select 'bucket', b.id, 'public=' || b.public || '; size_limit=' || coalesce(b.file_size_limit::text, '') || '; mime=' || coalesce(array_to_string(b.allowed_mime_types, ','), '')
    from storage.buckets b
  union all
  select 'objects', o.bucket_id, count(*) || ' files; ' || md5(string_agg(o.name, '|' order by o.name))
    from storage.objects o group by o.bucket_id
  union all
  select 'info', 'auth.users', count(*)::text from auth.users
) manifest
order by section, item;
