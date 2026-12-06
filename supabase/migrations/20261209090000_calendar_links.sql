-- Calendar links (iPhone/iCloud, Outlook, Google secret address) next to
-- Google Calendar, and one "share with partner" switch for both.
--
-- Same rules as Phase 5: these tables are server-side only. The
-- google-calendar Edge Function (service role) stores each link encrypted,
-- reads the feed itself, and filters what a partner sees on every request.
--
--   calendar_settings   : per person, the single "share with partner" switch
--                         (moved out of google_connections so someone with
--                         only a calendar link can share too)
--   calendar_links      : up to 5 feed links per person; url encrypted (AES-GCM)
--   calendar_link_cache : parsed events per link and window (5 minutes)

create table public.calendar_settings (
  user_id            uuid primary key references auth.users (id) on delete cascade,
  share_with_partner boolean not null default false,
  updated_at         timestamptz not null default now()
);

insert into public.calendar_settings (user_id, share_with_partner)
select user_id, share_with_partner from public.google_connections where share_with_partner
on conflict (user_id) do nothing;

comment on column public.google_connections.share_with_partner is
  'Unused since calendar links: the switch lives in calendar_settings.';

create table public.calendar_links (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (length(name) between 1 and 100),
  url_enc    text not null,
  url_hash   text not null,
  color      text,
  selected   boolean not null default true,
  share_mode text not null default 'busy' check (share_mode in ('none', 'busy', 'details')),
  status     text not null default 'active' check (status in ('active', 'broken')),
  created_at timestamptz not null default now(),
  unique (user_id, url_hash)
);
create index calendar_links_user_idx on public.calendar_links (user_id);

create table public.calendar_link_cache (
  link_id      uuid not null references public.calendar_links (id) on delete cascade,
  window_start timestamptz not null,
  window_end   timestamptz not null,
  fetched_at   timestamptz not null default now(),
  events       jsonb not null,
  primary key (link_id, window_start, window_end)
);

alter table public.calendar_settings   enable row level security;
alter table public.calendar_links      enable row level security;
alter table public.calendar_link_cache enable row level security;

-- No policies and no grants: only the service role (Edge Function) can touch these.
revoke all on public.calendar_settings, public.calendar_links, public.calendar_link_cache from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Service-role functions used by the google-calendar Edge Function
-- ---------------------------------------------------------------------------

-- The share switch and the links (with their encrypted urls) of a person.
create or replace function public.cal_sources(p_user_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'share_with_partner', coalesce((select s.share_with_partner from public.calendar_settings s where s.user_id = p_user_id), false),
    'links', coalesce((select jsonb_agg(jsonb_build_object(
        'link_id', l.id, 'name', l.name, 'url_enc', l.url_enc, 'color', l.color,
        'selected', l.selected, 'share_mode', l.share_mode, 'status', l.status)
        order by l.created_at) from public.calendar_links l where l.user_id = p_user_id), '[]'::jsonb));
$$;

-- Turning sharing on needs something to share: Google or at least one link.
create or replace function public.cal_set_share(p_user_id uuid, p_share boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_share and not exists (select 1 from public.google_connections where user_id = p_user_id)
     and not exists (select 1 from public.calendar_links where user_id = p_user_id) then
    raise exception 'NOT_CONNECTED' using errcode = 'P0001', hint = 'Connect Google Calendar or add a calendar link first.';
  end if;
  insert into public.calendar_settings as s (user_id, share_with_partner) values (p_user_id, p_share)
  on conflict (user_id) do update set share_with_partner = excluded.share_with_partner, updated_at = now();
end;
$$;

create or replace function public.cal_link_add(p_user_id uuid, p_name text, p_url_enc text, p_url_hash text, p_color text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  -- Serialise adds per person so the limit holds under concurrent requests.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 42));
  if not exists (select 1 from public.couple_members where user_id = p_user_id) then
    raise exception 'NO_COUPLE' using errcode = 'P0001', hint = 'Join a couple space first.';
  end if;
  if exists (select 1 from public.calendar_links where user_id = p_user_id and url_hash = p_url_hash) then
    raise exception 'DUPLICATE' using errcode = 'P0001', hint = 'That calendar link is already added.';
  end if;
  if (select count(*) from public.calendar_links where user_id = p_user_id) >= 5 then
    raise exception 'TOO_MANY' using errcode = 'P0001', hint = 'You can add up to 5 calendar links.';
  end if;
  insert into public.calendar_links (user_id, name, url_enc, url_hash, color)
  values (p_user_id, left(coalesce(nullif(trim(p_name), ''), 'Calendar'), 100), p_url_enc, p_url_hash, p_color)
  returning id into v_id;
  return v_id;
end;
$$;

-- Show / share choices per link. Cached events of hidden links are dropped.
create or replace function public.cal_link_update(p_user_id uuid, p_links jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_item jsonb;
begin
  for v_item in select * from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) loop
    if coalesce(v_item ->> 'share_mode', 'busy') not in ('none', 'busy', 'details') then
      raise exception 'BAD_MODE' using errcode = 'P0001', hint = 'Choose nothing, busy only, or details.';
    end if;
    update public.calendar_links
       set selected = coalesce((v_item ->> 'selected')::boolean, selected),
           share_mode = coalesce(v_item ->> 'share_mode', share_mode)
     where user_id = p_user_id and id::text = v_item ->> 'link_id';
  end loop;
  delete from public.calendar_link_cache c
   using public.calendar_links l
   where l.id = c.link_id and l.user_id = p_user_id and not l.selected;
end;
$$;

-- With nothing left to share, the switch goes back to off, so a later
-- reconnect starts private again (as a Google disconnect always did).
create or replace function public.cal_reset_share_if_empty(p_user_id uuid)
returns void
language sql security definer
set search_path = ''
as $$
  delete from public.calendar_settings
   where user_id = p_user_id
     and not exists (select 1 from public.google_connections where user_id = p_user_id)
     and not exists (select 1 from public.calendar_links where user_id = p_user_id);
$$;

create or replace function public.cal_link_remove(p_user_id uuid, p_link_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.calendar_links where user_id = p_user_id and id = p_link_id;  -- cache cascades
  perform public.cal_reset_share_if_empty(p_user_id);
end;
$$;

create or replace function public.cal_link_set_status(p_user_id uuid, p_link_id uuid, p_status text)
returns void
language sql security definer
set search_path = ''
as $$
  update public.calendar_links set status = p_status where user_id = p_user_id and id = p_link_id;
  delete from public.calendar_link_cache where p_status = 'broken' and link_id = p_link_id;
$$;

create or replace function public.cal_link_cache_get(p_user_id uuid, p_link_id uuid, p_start timestamptz, p_end timestamptz, p_max_age_seconds integer)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select c.events from public.calendar_link_cache c join public.calendar_links l on l.id = c.link_id
   where l.user_id = p_user_id and c.link_id = p_link_id and c.window_start = p_start and c.window_end = p_end
     and c.fetched_at > now() - make_interval(secs => p_max_age_seconds);
$$;

create or replace function public.cal_link_cache_put(p_user_id uuid, p_link_id uuid, p_start timestamptz, p_end timestamptz, p_events jsonb)
returns void
language sql security definer
set search_path = ''
as $$
  delete from public.calendar_link_cache where link_id = p_link_id and fetched_at < now() - interval '1 day';
  insert into public.calendar_link_cache (link_id, window_start, window_end, events)
  select p_link_id, p_start, p_end, p_events
   where exists (select 1 from public.calendar_links where user_id = p_user_id and id = p_link_id and selected)
  on conflict (link_id, window_start, window_end)
  do update set events = excluded.events, fetched_at = now();
$$;

-- A Google disconnect now also resets the share switch when no links remain.
create or replace function public.gcal_disconnect(p_user_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_conn public.google_connections;
begin
  delete from public.google_connections where user_id = p_user_id returning * into v_conn;
  delete from public.google_calendars where user_id = p_user_id;
  delete from public.google_event_cache where user_id = p_user_id;
  delete from public.google_oauth_states where user_id = p_user_id;
  perform public.cal_reset_share_if_empty(p_user_id);
  return jsonb_build_object('refresh_token_enc', v_conn.refresh_token_enc, 'access_token_enc', v_conn.access_token_enc);
end;
$$;

do $$
declare
  f text;
  fns text[] := array[
    'public.cal_sources(uuid)', 'public.cal_set_share(uuid, boolean)',
    'public.cal_link_add(uuid, text, text, text, text)', 'public.cal_link_update(uuid, jsonb)',
    'public.cal_reset_share_if_empty(uuid)', 'public.cal_link_remove(uuid, uuid)',
    'public.cal_link_set_status(uuid, uuid, text)',
    'public.cal_link_cache_get(uuid, uuid, timestamptz, timestamptz, integer)',
    'public.cal_link_cache_put(uuid, uuid, timestamptz, timestamptz, jsonb)',
    'public.gcal_disconnect(uuid)'];
begin
  foreach f in array fns loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
