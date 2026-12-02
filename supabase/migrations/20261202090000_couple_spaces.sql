-- Phase 1 · Accounts and private couple spaces
--
-- Each person signs in individually (Supabase Auth). A couple space holds at
-- most two members; a person belongs to at most one couple space. Partners
-- join with a short-lived, single-use invite link. Only a SHA-256 hash of
-- the invite token is stored.
--
-- All writes that need cross-row checks go through SECURITY DEFINER RPCs so
-- the rules live in the database and can be reused by a future mobile app.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text not null check (char_length(btrim(display_name)) between 1 and 40),
  avatar_emoji  text not null default '🐻' check (char_length(avatar_emoji) between 1 and 8),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.couples (
  id             uuid primary key default gen_random_uuid(),
  name           text not null default 'Baobao Universe'
                 check (char_length(btrim(name)) between 1 and 60),
  timezone       text not null default 'Asia/Singapore',
  together_since date,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.couple_members (
  couple_id  uuid not null references public.couples (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (couple_id, user_id),
  -- One couple space per person keeps "my data" unambiguous everywhere.
  constraint couple_members_one_space_per_user unique (user_id)
);

create table public.couple_invites (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples (id) on delete cascade,
  token_hash  bytea not null unique,
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  used_by     uuid references auth.users (id) on delete set null,
  revoked_at  timestamptz
);

create index couple_invites_couple_idx on public.couple_invites (couple_id);

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so policies can call them without RLS recursion)
-- ---------------------------------------------------------------------------

create or replace function public.current_couple_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select couple_id from public.couple_members where user_id = auth.uid();
$$;

create or replace function public.is_couple_member(p_couple_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.couple_members
    where couple_id = p_couple_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_partner_or_self(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select p_user_id = auth.uid() or exists (
    select 1
    from public.couple_members mine
    join public.couple_members theirs on theirs.couple_id = mine.couple_id
    where mine.user_id = auth.uid() and theirs.user_id = p_user_id
  );
$$;

create or replace function public.is_valid_timezone(p_timezone text)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone);
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------

create or replace function public.couples_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_valid_timezone(new.timezone) then
    raise exception 'Unknown timezone: %', new.timezone using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger couples_guard
before insert or update on public.couples
for each row execute function public.couples_guard();

create trigger profiles_touch
before update on public.profiles
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.profiles        enable row level security;
alter table public.couples         enable row level security;
alter table public.couple_members  enable row level security;
alter table public.couple_invites  enable row level security;

revoke all on public.profiles, public.couples, public.couple_members, public.couple_invites from anon;
revoke all on public.couple_members, public.couple_invites from authenticated;
revoke all on public.couples from authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, update (name, timezone, together_since) on public.couples to authenticated;
grant select on public.couple_members to authenticated;
grant select (id, couple_id, created_by, created_at, expires_at, used_at, used_by, revoked_at)
  on public.couple_invites to authenticated;

create policy "profiles: read self and partner"
  on public.profiles for select to authenticated
  using (public.is_partner_or_self(id));

create policy "profiles: create own"
  on public.profiles for insert to authenticated
  with check (id = auth.uid());

create policy "profiles: update own"
  on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "couples: members read"
  on public.couples for select to authenticated
  using (public.is_couple_member(id));

create policy "couples: members update settings"
  on public.couples for update to authenticated
  using (public.is_couple_member(id)) with check (public.is_couple_member(id));

create policy "couple_members: members read"
  on public.couple_members for select to authenticated
  using (public.is_couple_member(couple_id));

create policy "couple_invites: members read"
  on public.couple_invites for select to authenticated
  using (public.is_couple_member(couple_id));

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

create or replace function public.upsert_my_profile(p_display_name text, p_avatar_emoji text default null)
returns public.profiles
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.profiles;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  insert into public.profiles (id, display_name, avatar_emoji)
  values (v_uid, btrim(p_display_name), coalesce(nullif(btrim(p_avatar_emoji), ''), '🐻'))
  on conflict (id) do update
    set display_name = excluded.display_name,
        avatar_emoji = coalesce(nullif(btrim(p_avatar_emoji), ''), public.profiles.avatar_emoji)
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.create_couple(
  p_name text,
  p_timezone text,
  p_display_name text,
  p_together_since date default null
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'You are already in a couple space.' using errcode = '23505';
  end if;

  perform public.upsert_my_profile(p_display_name, null);

  insert into public.couples (name, timezone, together_since, created_by)
  values (coalesce(nullif(btrim(p_name), ''), 'Baobao Universe'),
          coalesce(nullif(btrim(p_timezone), ''), 'Asia/Singapore'),
          p_together_since, v_uid)
  returning id into v_couple;

  insert into public.couple_members (couple_id, user_id) values (v_couple, v_uid);
  return v_couple;
end;
$$;

-- Returns the plaintext token exactly once. Creating a new invite revokes any
-- earlier unused invite for the same couple, so only one link is ever live.
create or replace function public.create_couple_invite(p_valid_hours integer default 72)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
  v_token text;
  v_hours integer := least(greatest(coalesce(p_valid_hours, 72), 1), 168);
begin
  select cm.couple_id into v_couple from public.couple_members cm where cm.user_id = v_uid;
  if v_couple is null then
    raise exception 'Create or join a couple space first.' using errcode = '42501';
  end if;

  perform 1 from public.couples c where c.id = v_couple for update;
  if (select count(*) from public.couple_members cm where cm.couple_id = v_couple) >= 2 then
    raise exception 'Your couple space already has two members.' using errcode = '23514';
  end if;

  update public.couple_invites ci
     set revoked_at = now()
   where ci.couple_id = v_couple and ci.used_at is null and ci.revoked_at is null;

  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');

  return query
  insert into public.couple_invites as ci (couple_id, token_hash, created_by, expires_at)
  values (v_couple, extensions.digest(v_token, 'sha256'), v_uid, now() + make_interval(hours => v_hours))
  returning ci.id, v_token, ci.expires_at;
end;
$$;

create or replace function public.accept_couple_invite(p_token text, p_display_name text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.couple_invites;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) < 20 then
    raise exception 'This invite link is not valid.' using errcode = '22023';
  end if;

  -- Lock the invite row so two simultaneous accepts cannot both succeed.
  select * into v_invite
    from public.couple_invites
   where token_hash = extensions.digest(p_token, 'sha256')
   for update;

  if v_invite.id is null or v_invite.revoked_at is not null then
    raise exception 'This invite link is not valid.' using errcode = '22023';
  end if;
  if v_invite.used_at is not null then
    raise exception 'This invite link has already been used.' using errcode = '22023';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'This invite link has expired. Ask your partner for a new one.' using errcode = '22023';
  end if;
  if exists (select 1 from public.couple_members where user_id = v_uid) then
    raise exception 'You are already in a couple space.' using errcode = '23505';
  end if;

  perform 1 from public.couples where id = v_invite.couple_id for update;
  if (select count(*) from public.couple_members where couple_id = v_invite.couple_id) >= 2 then
    raise exception 'This couple space is already full.' using errcode = '23514';
  end if;

  perform public.upsert_my_profile(p_display_name, null);
  insert into public.couple_members (couple_id, user_id) values (v_invite.couple_id, v_uid);
  update public.couple_invites set used_at = now(), used_by = v_uid where id = v_invite.id;
  return v_invite.couple_id;
end;
$$;

create or replace function public.revoke_couple_invite(p_invite_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.couple_invites
     set revoked_at = coalesce(revoked_at, now())
   where id = p_invite_id
     and used_at is null
     and public.is_couple_member(couple_id);
  if not found then
    raise exception 'Invite not found.' using errcode = 'P0002';
  end if;
end;
$$;

-- One round trip for the app shell: my profile, my couple and both members.
create or replace function public.get_my_space()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = auth.uid()),
    'couple',  (select to_jsonb(c) from public.couples c where c.id = public.current_couple_id()),
    'members', coalesce((
       select jsonb_agg(jsonb_build_object(
                'user_id', cm.user_id,
                'joined_at', cm.joined_at,
                'display_name', p.display_name,
                'avatar_emoji', p.avatar_emoji,
                'is_me', cm.user_id = auth.uid()) order by cm.joined_at)
         from public.couple_members cm
         left join public.profiles p on p.id = cm.user_id
        where cm.couple_id = public.current_couple_id()), '[]'::jsonb),
    'active_invite', (
       select jsonb_build_object('id', ci.id, 'expires_at', ci.expires_at)
         from public.couple_invites ci
        where ci.couple_id = public.current_couple_id()
          and ci.used_at is null and ci.revoked_at is null and ci.expires_at > now()
        order by ci.created_at desc limit 1)
  );
$$;

-- Supabase grants EXECUTE on new functions to anon by default; close that.
revoke execute on function
  public.current_couple_id(),
  public.is_couple_member(uuid),
  public.is_partner_or_self(uuid),
  public.upsert_my_profile(text, text),
  public.create_couple(text, text, text, date),
  public.create_couple_invite(integer),
  public.accept_couple_invite(text, text),
  public.revoke_couple_invite(uuid),
  public.get_my_space()
from public, anon;

grant execute on function
  public.current_couple_id(),
  public.is_couple_member(uuid),
  public.is_partner_or_self(uuid),
  public.upsert_my_profile(text, text),
  public.create_couple(text, text, text, date),
  public.create_couple_invite(integer),
  public.accept_couple_invite(text, text),
  public.revoke_couple_invite(uuid),
  public.get_my_space()
to authenticated;
