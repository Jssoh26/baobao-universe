-- ROLLBACK of the diary stopgap: restores exactly the privileges production
-- had before (from the December 2026 export: DELETE, INSERT, REFERENCES,
-- SELECT, TRIGGER, TRUNCATE, UPDATE for anon and authenticated). The diary's
-- original policies were never touched, so behaviour returns to exactly what
-- it was. Diary rows are not touched.

begin;

grant delete, insert, references, select, trigger, truncate, update
  on table public.diary_entries to anon, authenticated;

do $$
begin
  if not (has_table_privilege('anon', 'public.diary_entries', 'select')
          and has_table_privilege('anon', 'public.diary_entries', 'insert')
          and has_table_privilege('anon', 'public.diary_entries', 'update')
          and has_table_privilege('anon', 'public.diary_entries', 'delete')) then
    raise exception 'Rollback did not restore anon access.';
  end if;
  raise notice 'Diary access restored to its previous state.';
end;
$$;

commit;
