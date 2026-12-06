-- Test fixture: hosted Supabase also has default privileges in `public` that
-- belong to its own admin role. A restore run as `postgres` can't recreate
-- those (permission denied), so the restore list skips DEFAULT ACL entries.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    create role supabase_admin nologin;
  end if;
end $$;
alter default privileges for role supabase_admin in schema public grant all on sequences to anon, authenticated, service_role;
-- Production's public schema also grants USAGE to postgres explicitly.
grant usage on schema public to postgres;
