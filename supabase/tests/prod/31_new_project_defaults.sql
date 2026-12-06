-- Test fixture: what a brand-new Supabase project has before anything is
-- restored: API roles can use `public`, and new tables, sequences and
-- functions are granted to them by default. The restore must not let those
-- defaults undo the diary lockdown.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
