-- READ-ONLY check for the diary stopgap. Run before and after applying it
-- (and after a rollback). Changes nothing.
--
-- Expected AFTER the stopgap:
--   diary_entries · anon            -> (none)
--   diary_entries · authenticated   -> (none)
--   songs / memories / monthly_videos rows identical to BEFORE
--   the 4 diary policies still listed
--   diary row count and fingerprint identical to BEFORE

select 'privileges' as check, t.name || ' · ' || r.role as item,
       coalesce(nullif(concat_ws(',',
         case when has_table_privilege(r.role, format('public.%I', t.name), 'select') then 'select' end,
         case when has_table_privilege(r.role, format('public.%I', t.name), 'insert') then 'insert' end,
         case when has_table_privilege(r.role, format('public.%I', t.name), 'update') then 'update' end,
         case when has_table_privilege(r.role, format('public.%I', t.name), 'delete') then 'delete' end), ''), '(none)') as detail
  from unnest(array['diary_entries', 'songs', 'memories', 'monthly_videos']) as t(name),
       unnest(array['anon', 'authenticated']) as r(role)
union all
select 'diary policy', policyname, cmd || ' to ' || array_to_string(roles, ',')
  from pg_policies where schemaname = 'public' and tablename = 'diary_entries'
union all
select 'diary rows', 'count', count(*)::text from public.diary_entries
union all
select 'diary rows', 'fingerprint', md5(coalesce(string_agg(to_jsonb(d)::text, '|' order by d.id), '')) from public.diary_entries d
order by 1, 2;
