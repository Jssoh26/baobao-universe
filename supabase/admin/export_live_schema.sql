-- READ-ONLY schema and policy export. Changes nothing.
-- Run in the Supabase SQL Editor of the project you want to describe, then
-- download the result as CSV. It lists structure, security settings and row
-- COUNTS only — no row contents, no secrets, no personal data.

with
public_tables as (
  select c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
)
select * from (
  -- 1. Tables and whether row-level security is on
  select 1 as section, 'table' as kind, t.relname::text as name,
         'rls=' || t.relrowsecurity || ' force_rls=' || t.relforcerowsecurity as detail
    from public_tables t
  union all
  -- 2. Columns
  select 2, 'column', c.table_name || '.' || c.column_name,
         c.data_type || case when c.is_nullable = 'NO' then ' not null' else '' end
         || coalesce(' default ' || c.column_default, '')
    from information_schema.columns c where c.table_schema = 'public'
  union all
  -- 3. Constraints (primary keys, unique, foreign keys, checks)
  select 3, 'constraint', t.relname || '.' || con.conname, pg_get_constraintdef(con.oid)
    from pg_constraint con join public_tables t on t.oid = con.conrelid
  union all
  -- 4. Indexes
  select 4, 'index', i.tablename || '.' || i.indexname, i.indexdef
    from pg_indexes i where i.schemaname = 'public'
  union all
  -- 5. Policies on public tables and on storage
  select 5, 'policy', p.schemaname || '.' || p.tablename || ' · ' || p.policyname,
         p.cmd || ' to ' || array_to_string(p.roles, ',') || ' using (' || coalesce(p.qual, '') || ') check (' || coalesce(p.with_check, '') || ')'
    from pg_policies p where p.schemaname in ('public', 'storage')
  union all
  -- 6. What the API roles may do with each public table
  select 6, 'grant', g.table_name || ' → ' || g.grantee, string_agg(g.privilege_type, ',' order by g.privilege_type)
    from information_schema.role_table_grants g
   where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated')
   group by g.table_name, g.grantee
  union all
  -- 7. Triggers
  select 7, 'trigger', event_object_table || '.' || trigger_name, action_timing || ' ' || string_agg(event_manipulation, '/') || ' ' || action_statement
    from information_schema.triggers where trigger_schema = 'public'
   group by event_object_table, trigger_name, action_timing, action_statement
  union all
  -- 8. Functions in public (names and arguments only)
  select 8, 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         case when p.prosecdef then 'security definer' else 'security invoker' end
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all
  -- 9. Storage buckets
  select 9, 'bucket', b.id, 'public=' || b.public || ' size_limit=' || coalesce(b.file_size_limit::text, 'none')
         || ' mime=' || coalesce(array_to_string(b.allowed_mime_types, ','), 'any')
    from storage.buckets b
  union all
  -- 10. Extensions
  select 10, 'extension', e.extname, e.extversion from pg_extension e
  union all
  -- 11. Row counts of the existing content tables (no contents)
  select 11, 'rows', t.relname,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', t.relname), false, true, '')))[1]::text
    from public_tables t
   where t.relname in ('songs', 'diary_entries', 'memories', 'monthly_videos')
  union all
  -- 12. Storage objects per bucket (counts only)
  select 12, 'objects', o.bucket_id, count(*)::text from storage.objects o group by o.bucket_id
) export
order by section, name;
