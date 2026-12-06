-- Minimal stand-in for the parts of a Supabase database that the migrations
-- rely on, so they can be tested on a plain PostgreSQL 15+/16 server.
-- PostgREST applies RLS by switching to the "authenticated" role and setting
-- request.jwt.claims; tests do exactly the same via tests.act_as().
-- NOT a migration. Never run this against a real Supabase project.

-- Roles are cluster-wide: create them once, reuse them in other test databases.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end
$$;

create schema auth;
create schema extensions;
create schema storage;
create extension pgcrypto with schema extensions;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create function auth.uid() returns uuid language sql stable as $$
  select nullif(
    coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ), '')::uuid
$$;

create table storage.buckets (
  id text primary key,
  name text not null,
  owner uuid,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz default now()
);

create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid default auth.uid(),
  metadata jsonb,
  created_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;

-- Like Supabase's storage.protect_delete(): buckets can't be deleted with SQL,
-- only through the Storage API.
create function storage.protect_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Direct deletion from storage tables is not allowed. Use the Storage API instead.';
end;
$$;
create trigger protect_buckets_delete before delete on storage.buckets
  for each statement execute function storage.protect_delete();

create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;

grant usage on schema public, auth, extensions, storage to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
grant execute on all functions in schema extensions to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;

-- Supabase's default privileges: everything new in public is granted to the
-- API roles, which is why RLS (and revoking function EXECUTE) matters.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Test helpers
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.user_id(p_email text) returns uuid language sql stable security definer as $$
  select id from auth.users where email = p_email
$$;

-- Call after RESET ROLE: switches to the API role for a user (or anon).
create function tests.act_as(p_email text) returns void language plpgsql as $$
begin
  if p_email is null then
    perform set_config('request.jwt.claims', '', false);
    perform set_config('role', 'anon', false);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', tests.user_id(p_email), 'role', 'authenticated')::text, false);
    perform set_config('role', 'authenticated', false);
  end if;
end;
$$;

create function tests.ok(p_condition boolean, p_message text) returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'FAIL: %', p_message;
  end if;
  raise notice 'ok - %', p_message;
end;
$$;

create function tests.throws(p_sql text, p_message text, p_expect text default null) returns void language plpgsql as $$
declare
  v_err text;
begin
  begin
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  if v_err is null then
    raise exception 'FAIL (expected an error): %', p_message;
  end if;
  if p_expect is not null and position(lower(p_expect) in lower(v_err)) = 0 then
    raise exception 'FAIL: % — wrong error: %', p_message, v_err;
  end if;
  raise notice 'ok - % (%)', p_message, v_err;
end;
$$;

-- Number of rows a statement affects, run as the current role.
create function tests.affected(p_sql text) returns bigint language plpgsql as $$
declare
  v_count bigint;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create function tests.clear_claims() returns void language sql as $$
  select set_config('request.jwt.claims', '', false); select null::void
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;
