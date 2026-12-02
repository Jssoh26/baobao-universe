-- Phase 3 · Xiaobaobao cloud pets and Chrome extension sync
--
-- Each person has at most one pet. The server is the source of truth for its
-- saved progress. Care rules run in the pet-sync Edge Function (the
-- extension's own life.js); this schema provides:
--   * pets(state jsonb, version)       optimistic concurrency per pet
--   * pet_actions(action_id)           every care action applied exactly once
--   * pet_devices(token_hash)          revocable extension links
--   * pet_pair_codes(code_hash)        short-lived, single-use pairing codes
--   * pet_archives                     a copy of any state replaced by an import
--
-- Only these leave the browser: the pet's game state and the chosen
-- accessory. Site permissions, page position, browser preferences and local
-- AI credentials never reach the server.

create table public.pets (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  couple_id   uuid references public.couples (id) on delete set null,
  name        text not null default 'Xiaobaobao' check (char_length(btrim(name)) between 1 and 30),
  state       jsonb not null,
  version     bigint not null default 1,
  source      text not null check (source in ('web', 'extension_import')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.pet_devices (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  token_hash         bytea not null unique,
  name               text not null default 'Chrome' check (char_length(name) between 1 and 60),
  created_at         timestamptz not null default now(),
  last_seen_at       timestamptz,
  import_decided_at  timestamptz,
  import_choice      text check (import_choice in ('imported', 'keep_cloud', 'use_extension', 'start_fresh')),
  revoked_at         timestamptz
);
create index pet_devices_user_idx on public.pet_devices (user_id);

create table public.pet_pair_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  code_hash  bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);

create table public.pet_actions (
  user_id       uuid not null references auth.users (id) on delete cascade,
  action_id     text not null check (char_length(action_id) between 8 and 80),
  type          text not null,
  device_id     uuid references public.pet_devices (id) on delete set null,
  applied_at    timestamptz not null default now(),
  version_after bigint not null,
  result        jsonb not null,
  primary key (user_id, action_id)
);

create table public.pet_archives (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  state       jsonb not null,
  version     bigint not null,
  reason      text not null,
  archived_at timestamptz not null default now()
);

alter table public.pets           enable row level security;
alter table public.pet_devices    enable row level security;
alter table public.pet_pair_codes enable row level security;
alter table public.pet_actions    enable row level security;
alter table public.pet_archives   enable row level security;

revoke all on public.pets, public.pet_devices, public.pet_pair_codes, public.pet_actions, public.pet_archives
  from anon, authenticated;

-- Partners may look at each other's pet; nobody writes directly.
grant select on public.pets to authenticated;
grant select (id, user_id, name, created_at, last_seen_at, import_decided_at, import_choice, revoked_at)
  on public.pet_devices to authenticated;
grant select (user_id, action_id, type, applied_at) on public.pet_actions to authenticated;

create policy "pets: own and partner read" on public.pets
  for select to authenticated using (public.is_partner_or_self(user_id));
create policy "pet_devices: own" on public.pet_devices
  for select to authenticated using (user_id = auth.uid());
create policy "pet_actions: own" on public.pet_actions
  for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Website RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_pet_pair_code()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text := '';
  v_expires timestamptz := now() + interval '10 minutes';
begin
  perform public._require_member();
  for i in 0..7 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  update public.pet_pair_codes set expires_at = least(expires_at, now())
   where user_id = auth.uid() and used_at is null;
  insert into public.pet_pair_codes (user_id, code_hash, expires_at)
  values (auth.uid(), extensions.digest(v_code, 'sha256'), v_expires);
  return jsonb_build_object('code', v_code, 'expires_at', v_expires);
end;
$$;

create or replace function public.revoke_pet_device(p_device_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.pet_devices set revoked_at = coalesce(revoked_at, now())
   where id = p_device_id and user_id = auth.uid();
  if not found then
    raise exception 'Device not found.' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.my_pet_devices()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'name', d.name, 'created_at', d.created_at, 'last_seen_at', d.last_seen_at,
           'import_choice', d.import_choice, 'revoked_at', d.revoked_at) order by d.created_at desc), '[]'::jsonb)
    from public.pet_devices d
   where d.user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- pet-sync Edge Function RPCs (service role only)
-- ---------------------------------------------------------------------------

-- Exchanges a pairing code for a device token (returned once, stored hashed).
create or replace function public.pet_pair(p_code text, p_device_name text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.pet_pair_codes;
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_device uuid;
begin
  select * into v_code from public.pet_pair_codes
   where code_hash = extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256')
   for update;
  if v_code.id is null or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'BAD_CODE' using errcode = 'P0001',
      hint = 'That code is invalid, used or expired. Make a new one on the Pet page (codes last 10 minutes).';
  end if;
  if not exists (select 1 from public.couple_members where user_id = v_code.user_id) then
    raise exception 'NO_COUPLE' using errcode = 'P0001', hint = 'Join a couple space first.';
  end if;
  update public.pet_pair_codes set used_at = now() where id = v_code.id;
  insert into public.pet_devices (user_id, token_hash, name)
  values (v_code.user_id, extensions.digest(v_token, 'sha256'),
          left(coalesce(nullif(btrim(p_device_name), ''), 'Chrome'), 60))
  returning id into v_device;
  return jsonb_build_object('device_id', v_device, 'user_id', v_code.user_id, 'token', v_token);
end;
$$;

create or replace function public.pet_device_auth(p_token text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_device public.pet_devices;
begin
  select * into v_device from public.pet_devices
   where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256');
  if v_device.id is null or v_device.revoked_at is not null then
    raise exception 'DEVICE_REVOKED' using errcode = 'P0001',
      hint = 'This browser is no longer linked. Link it again from the Pet page.';
  end if;
  update public.pet_devices set last_seen_at = now() where id = v_device.id;
  return jsonb_build_object('device_id', v_device.id, 'user_id', v_device.user_id,
                            'import_decided', v_device.import_decided_at is not null);
end;
$$;

create or replace function public.pet_unlink_device(p_device_id uuid)
returns void
language sql security definer
set search_path = ''
as $$
  update public.pet_devices set revoked_at = coalesce(revoked_at, now()) where id = p_device_id;
$$;

-- My pet (with version) and my partner's pet, plus the couple's "today".
create or replace function public.pet_get(p_user_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', p_user_id,
    'couple_id', m.couple_id,
    'today', public.couple_today(m.couple_id),
    'display_name', (select display_name from public.profiles where id = p_user_id),
    'pet', (select jsonb_build_object('state', p.state, 'version', p.version, 'name', p.name,
                                      'source', p.source, 'created_at', p.created_at)
              from public.pets p where p.user_id = p_user_id),
    'partner', (select jsonb_build_object('user_id', o.user_id, 'display_name', pr.display_name,
                                          'pet', (select jsonb_build_object('state', pp.state, 'name', pp.name)
                                                    from public.pets pp where pp.user_id = o.user_id))
                  from public.couple_members o
                  left join public.profiles pr on pr.id = o.user_id
                 where o.couple_id = m.couple_id and o.user_id <> p_user_id
                 limit 1))
  from public.couple_members m
  where m.user_id = p_user_id;
$$;

create or replace function public.pet_create(p_user_id uuid, p_state jsonb, p_source text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid;
  v_created uuid;
begin
  select couple_id into v_couple from public.couple_members where user_id = p_user_id;
  if v_couple is null then
    raise exception 'NO_COUPLE' using errcode = 'P0001', hint = 'Join a couple space first.';
  end if;
  insert into public.pets (user_id, couple_id, state, source)
  values (p_user_id, v_couple, p_state, p_source)
  on conflict (user_id) do nothing
  returning user_id into v_created;
  return (select jsonb_build_object('state', state, 'version', version, 'created', v_created is not null)
            from public.pets where user_id = p_user_id);
end;
$$;

-- Applies one computed state change if the pet is still at p_expected_version.
--   applied   : state saved, action recorded
--   duplicate : this action_id was already applied; the stored result is returned
--   conflict  : someone else changed the pet first; recompute and retry
create or replace function public.pet_commit(
  p_user_id uuid, p_action_id text, p_type text, p_expected_version bigint,
  p_state jsonb, p_result jsonb, p_device_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_prior public.pet_actions;
  v_version bigint;
begin
  select * into v_prior from public.pet_actions where user_id = p_user_id and action_id = p_action_id;
  if v_prior.action_id is not null then
    return jsonb_build_object('status', 'duplicate', 'version', v_prior.version_after, 'result', v_prior.result);
  end if;

  update public.pets
     set state = p_state, version = version + 1, updated_at = now()
   where user_id = p_user_id and version = p_expected_version
  returning version into v_version;
  if v_version is null then
    return jsonb_build_object('status', 'conflict');
  end if;

  begin
    insert into public.pet_actions (user_id, action_id, type, device_id, version_after, result)
    values (p_user_id, p_action_id, p_type, p_device_id, v_version, p_result);
  exception when unique_violation then
    -- The same action committed concurrently: undo our update.
    raise exception 'PET_RACE' using errcode = '40001';
  end;

  return jsonb_build_object('status', 'applied', 'version', v_version, 'result', p_result);
end;
$$;

-- One-time import decision for a newly linked browser.
--   imported      : no cloud pet existed; the browser's pet became the cloud pet
--   start_fresh   : no cloud pet existed; a new one was created
--   keep_cloud    : the cloud pet stays; the browser will adopt it
--   use_extension : the cloud pet is replaced by the browser's (old one archived)
create or replace function public.pet_import_decide(
  p_device_id uuid, p_choice text, p_state jsonb, p_expected_version bigint default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_device public.pet_devices;
  v_pet public.pets;
  v_couple uuid;
begin
  select * into v_device from public.pet_devices where id = p_device_id for update;
  if v_device.id is null or v_device.revoked_at is not null then
    raise exception 'DEVICE_REVOKED' using errcode = 'P0001', hint = 'This browser is no longer linked.';
  end if;
  if v_device.import_decided_at is not null then
    raise exception 'ALREADY_DECIDED' using errcode = 'P0001',
      hint = 'This browser already chose which Xiaobaobao to keep. Unlink and link again to choose again.';
  end if;

  select * into v_pet from public.pets where user_id = v_device.user_id for update;
  select couple_id into v_couple from public.couple_members where user_id = v_device.user_id;

  if v_pet.user_id is null then
    if p_choice not in ('imported', 'start_fresh') then
      raise exception 'NO_CLOUD_PET' using errcode = 'P0001', hint = 'There is no cloud Xiaobaobao yet: import or start fresh.';
    end if;
    insert into public.pets (user_id, couple_id, state, source)
    values (v_device.user_id, v_couple, p_state, case when p_choice = 'imported' then 'extension_import' else 'web' end);
  else
    if p_choice not in ('keep_cloud', 'use_extension') then
      raise exception 'CHOICE_REQUIRED' using errcode = 'P0001',
        hint = 'A cloud Xiaobaobao already exists: choose which one to keep.';
    end if;
    if p_choice = 'use_extension' then
      if v_pet.version <> p_expected_version then
        raise exception 'PET_CHANGED' using errcode = 'P0001',
          hint = 'Your cloud Xiaobaobao changed while you were choosing. Look again and choose.';
      end if;
      insert into public.pet_archives (user_id, state, version, reason)
      values (v_pet.user_id, v_pet.state, v_pet.version, 'replaced by extension import');
      update public.pets set state = p_state, version = version + 1, updated_at = now(), source = 'extension_import'
       where user_id = v_pet.user_id;
    end if;
  end if;

  update public.pet_devices set import_decided_at = now(), import_choice = p_choice where id = v_device.id;
  return (select jsonb_build_object('state', state, 'version', version) from public.pets where user_id = v_device.user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  public.create_pet_pair_code(), public.revoke_pet_device(uuid), public.my_pet_devices(),
  public.pet_pair(text, text), public.pet_device_auth(text), public.pet_unlink_device(uuid),
  public.pet_get(uuid), public.pet_create(uuid, jsonb, text),
  public.pet_commit(uuid, text, text, bigint, jsonb, jsonb, uuid),
  public.pet_import_decide(uuid, text, jsonb, bigint)
from public, anon, authenticated;

grant execute on function public.create_pet_pair_code(), public.revoke_pet_device(uuid), public.my_pet_devices() to authenticated;
grant execute on function
  public.pet_pair(text, text), public.pet_device_auth(text), public.pet_unlink_device(uuid),
  public.pet_get(uuid), public.pet_create(uuid, jsonb, text),
  public.pet_commit(uuid, text, text, bigint, jsonb, jsonb, uuid),
  public.pet_import_decide(uuid, text, jsonb, bigint)
to service_role;
