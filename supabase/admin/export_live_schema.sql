-- READ-ONLY schema and policy export (v2). Changes nothing.
-- Run in the Supabase SQL Editor of the project you want to describe, then
-- download the result as CSV. It lists structure, security settings, the
-- code of your own database functions/triggers, and row COUNTS only — no row
-- contents, no secrets, no personal data.
--
-- scripts/baseline-from-export.mjs turns the CSV into a local test database.

with
public_tables as (
  select c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
)
select * from (
  select 0 as section, 'export' as kind, 'version'::text as name, '2' as detail
  union all
  -- 1. Tables and row-level security switches
  select 1, 'table', t.relname::text, 'rls=' || t.relrowsecurity || ' force_rls=' || t.relforcerowsecurity
    from public_tables t
  union all
  -- 2. Columns with exact types (position keeps the original order)
  select 2, 'column', t.relname || '.' || a.attname,
         'pos=' || a.attnum
         || '; type=' || format_type(a.atttypid, a.atttypmod)
         || '; not_null=' || a.attnotnull
         || '; identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
         || '; generated=' || coalesce(nullif(a.attgenerated::text, ''), '-')
         || '; default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
    from public_tables t
    join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  union all
  -- 3. Constraints (primary keys, unique, foreign keys, checks)
  select 3, 'constraint', t.relname || '.' || con.conname, con.contype::text || ': ' || pg_get_constraintdef(con.oid)
    from pg_constraint con join public_tables t on t.oid = con.conrelid
  union all
  -- 4. Indexes
  select 4, 'index', i.tablename || '.' || i.indexname, i.indexdef
    from pg_indexes i where i.schemaname = 'public'
  union all
  -- 5. Policies on public tables and on storage
  select 5, 'policy', p.schemaname || '.' || p.tablename || ' · ' || p.policyname,
         p.permissive || ' ' || p.cmd || ' to ' || array_to_string(p.roles, ',')
         || ' using (' || coalesce(p.qual, '') || ') check (' || coalesce(p.with_check, '') || ')'
    from pg_policies p where p.schemaname in ('public', 'storage')
  union all
  -- 6. What the API roles may do with each public table
  select 6, 'grant', g.table_name || ' → ' || g.grantee, string_agg(g.privilege_type, ',' order by g.privilege_type)
    from information_schema.role_table_grants g
   where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated')
   group by g.table_name, g.grantee
  union all
  -- 7. Triggers on public tables and on auth.users (e.g. "create a profile on sign-up")
  select 7, 'trigger', c.relname || '.' || tg.tgname, pg_get_triggerdef(tg.oid)
    from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not tg.tgisinternal and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname = 'users'))
  union all
  -- 8. Your own functions in public, with their code
  select 8, 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', pg_get_functiondef(p.oid)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and not exists (select 1 from pg_depend dep where dep.objid = p.oid and dep.deptype = 'e')
  union all
  -- 9. Enum types and views in public
  select 9, 'enum', t.typname, string_agg(e.enumlabel, ',' order by e.enumsortorder)
    from pg_type t join pg_enum e on e.enumtypid = t.oid join pg_namespace n on n.oid = t.typnamespace
   where n.nspname = 'public' group by t.typname
  union all
  select 9, 'view', v.viewname, v.definition from pg_views v where v.schemaname = 'public'
  union all
  -- 10. Storage buckets
  select 10, 'bucket', b.id, 'public=' || b.public || '; size_limit=' || coalesce(b.file_size_limit::text, '')
         || '; mime=' || coalesce(array_to_string(b.allowed_mime_types, ','), '')
    from storage.buckets b
  union all
  -- 11. Extensions
  select 11, 'extension', e.extname, e.extversion from pg_extension e
  union all
  -- 12. Row counts of every public table, and of sign-ups (no contents)
  select 12, 'rows', t.relname,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', t.relname), false, true, '')))[1]::text
    from public_tables t
  union all
  select 12, 'rows', 'auth.users', (select count(*)::text from auth.users)
  union all
  -- 13. Storage objects per bucket (counts only)
  select 13, 'objects', o.bucket_id, count(*)::text from storage.objects o group by o.bucket_id
) export
order by section, name;
