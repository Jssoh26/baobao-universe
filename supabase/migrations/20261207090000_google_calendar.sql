-- Phase 5 · Read-only Google Calendar
--
-- Everything here is server-side only: the google-calendar Edge Function
-- (service role) reads and writes these tables; the website and app never
-- see tokens, raw events or other people's settings. Partner visibility is
-- decided by the function on every request from the owner's CURRENT
-- settings, so turning sharing off or disconnecting takes effect at once,
-- even for results already in the cache.
--
--   google_connections : one Google account per person; access/refresh
--                        tokens encrypted (AES-GCM) by the function
--   google_calendars   : the person's calendars; `selected` = shown in my
--                        schedule; `share_mode` = what my partner may see
--                        from it when partner sharing is on (none/busy/details)
--   google_oauth_states: single-use, 10-minute OAuth state + PKCE verifier
--   google_event_cache : the owner's raw events per calendar/window (5 min);
--                        only ever filtered through the sharing rules

create table public.google_connections (
  user_id                 uuid primary key references auth.users (id) on delete cascade,
  google_account          text,
  scopes                  text[] not null default '{}',
  access_token_enc        text,
  access_token_expires_at timestamptz,
  refresh_token_enc       text,
  status                  text not null default 'active' check (status in ('active', 'needs_reconnect')),
  share_with_partner      boolean not null default false,
  connected_at            timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create table public.google_calendars (
  user_id     uuid not null references auth.users (id) on delete cascade,
  calendar_id text not null,
  summary     text,
  color       text,
  time_zone   text,
  is_primary  boolean not null default false,
  access_role text,
  selected    boolean not null default false,
  share_mode  text not null default 'busy' check (share_mode in ('none', 'busy', 'details')),
  primary key (user_id, calendar_id)
);

create table public.google_oauth_states (
  state_hash    bytea primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  code_verifier text not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  used_at       timestamptz
);

create table public.google_event_cache (
  user_id      uuid not null references auth.users (id) on delete cascade,
  calendar_id  text not null,
  window_start timestamptz not null,
  window_end   timestamptz not null,
  fetched_at   timestamptz not null default now(),
  events       jsonb not null,
  primary key (user_id, calendar_id, window_start, window_end)
);

alter table public.google_connections  enable row level security;
alter table public.google_calendars    enable row level security;
alter table public.google_oauth_states enable row level security;
alter table public.google_event_cache  enable row level security;

-- No policies and no grants: only the service role (Edge Function) can touch these.
revoke all on public.google_connections, public.google_calendars, public.google_oauth_states, public.google_event_cache
  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Service-role functions used by the google-calendar Edge Function
-- ---------------------------------------------------------------------------

create or replace function public.gcal_state_create(p_user_id uuid, p_state text, p_code_verifier text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.couple_members where user_id = p_user_id) then
    raise exception 'NO_COUPLE' using errcode = 'P0001', hint = 'Join a couple space first.';
  end if;
  delete from public.google_oauth_states where user_id = p_user_id or expires_at < now() - interval '1 day';
  insert into public.google_oauth_states (state_hash, user_id, code_verifier, expires_at)
  values (extensions.digest(p_state, 'sha256'), p_user_id, p_code_verifier, now() + interval '10 minutes');
end;
$$;

create or replace function public.gcal_state_consume(p_state text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.google_oauth_states;
begin
  update public.google_oauth_states
     set used_at = now()
   where state_hash = extensions.digest(coalesce(p_state, ''), 'sha256')
     and used_at is null and expires_at > now()
  returning * into v_row;
  if v_row.user_id is null then
    raise exception 'BAD_STATE' using errcode = 'P0001', hint = 'This sign-in link expired or was already used. Try connecting again.';
  end if;
  return jsonb_build_object('user_id', v_row.user_id, 'code_verifier', v_row.code_verifier);
end;
$$;

-- Saves a (re)connection. Calendar choices survive a reconnect; new calendars
-- start with the primary one shown and nothing shared.
create or replace function public.gcal_save_connection(
  p_user_id uuid, p_account text, p_scopes text[], p_access_enc text, p_expires_at timestamptz,
  p_refresh_enc text, p_calendars jsonb
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.google_connections as c
    (user_id, google_account, scopes, access_token_enc, access_token_expires_at, refresh_token_enc, status)
  values (p_user_id, p_account, p_scopes, p_access_enc, p_expires_at, p_refresh_enc, 'active')
  on conflict (user_id) do update
    set google_account = excluded.google_account, scopes = excluded.scopes,
        access_token_enc = excluded.access_token_enc, access_token_expires_at = excluded.access_token_expires_at,
        refresh_token_enc = coalesce(excluded.refresh_token_enc, c.refresh_token_enc),
        status = 'active', updated_at = now();

  delete from public.google_calendars g
   where g.user_id = p_user_id
     and not exists (select 1 from jsonb_array_elements(p_calendars) x where x ->> 'id' = g.calendar_id);

  insert into public.google_calendars (user_id, calendar_id, summary, color, time_zone, is_primary, access_role, selected)
  select p_user_id, x ->> 'id', left(x ->> 'summary', 200), x ->> 'color', x ->> 'time_zone',
         coalesce((x ->> 'primary')::boolean, false), x ->> 'access_role', coalesce((x ->> 'primary')::boolean, false)
    from jsonb_array_elements(p_calendars) x
  on conflict (user_id, calendar_id) do update
    set summary = excluded.summary, color = excluded.color, time_zone = excluded.time_zone,
        is_primary = excluded.is_primary, access_role = excluded.access_role;

  delete from public.google_event_cache where user_id = p_user_id;
end;
$$;

-- Everything the function needs about a person and their partner.
create or replace function public.gcal_context(p_user_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with me as (
    select m.couple_id, c.timezone from public.couple_members m join public.couples c on c.id = m.couple_id
     where m.user_id = p_user_id
  ), partner as (
    select o.user_id from public.couple_members o, me where o.couple_id = me.couple_id and o.user_id <> p_user_id limit 1
  )
  select jsonb_build_object(
    'user_id', p_user_id,
    'couple_id', (select couple_id from me),
    'timezone', (select timezone from me),
    'partner_id', (select user_id from partner),
    'partner_name', (select display_name from public.profiles where id = (select user_id from partner)))
  where exists (select 1 from me);
$$;

create or replace function public.gcal_get(p_user_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select case when c.user_id is null then null else jsonb_build_object(
    'user_id', c.user_id, 'google_account', c.google_account, 'scopes', c.scopes,
    'access_token_enc', c.access_token_enc, 'access_token_expires_at', c.access_token_expires_at,
    'refresh_token_enc', c.refresh_token_enc, 'status', c.status, 'share_with_partner', c.share_with_partner,
    'connected_at', c.connected_at,
    'calendars', coalesce((select jsonb_agg(jsonb_build_object(
        'calendar_id', g.calendar_id, 'summary', g.summary, 'color', g.color, 'time_zone', g.time_zone,
        'is_primary', g.is_primary, 'access_role', g.access_role, 'selected', g.selected, 'share_mode', g.share_mode)
        order by g.is_primary desc, g.summary) from public.google_calendars g where g.user_id = c.user_id), '[]'::jsonb))
  end
  from (select p_user_id as uid) x
  left join public.google_connections c on c.user_id = x.uid;
$$;

create or replace function public.gcal_update_tokens(p_user_id uuid, p_access_enc text, p_expires_at timestamptz, p_refresh_enc text default null)
returns void
language sql security definer
set search_path = ''
as $$
  update public.google_connections
     set access_token_enc = p_access_enc, access_token_expires_at = p_expires_at,
         refresh_token_enc = coalesce(p_refresh_enc, refresh_token_enc), updated_at = now()
   where user_id = p_user_id;
$$;

-- Google refused the stored credentials (revoked/expired refresh token):
-- forget them and everything cached; the person must reconnect.
create or replace function public.gcal_mark_revoked(p_user_id uuid)
returns void
language sql security definer
set search_path = ''
as $$
  update public.google_connections
     set status = 'needs_reconnect', access_token_enc = null, access_token_expires_at = null,
         refresh_token_enc = null, updated_at = now()
   where user_id = p_user_id;
  delete from public.google_event_cache where user_id = p_user_id;
$$;

create or replace function public.gcal_update_settings(p_user_id uuid, p_share boolean, p_calendars jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_item jsonb;
begin
  if not exists (select 1 from public.google_connections where user_id = p_user_id) then
    raise exception 'NOT_CONNECTED' using errcode = 'P0001', hint = 'Connect Google Calendar first.';
  end if;
  if p_share is not null then
    update public.google_connections set share_with_partner = p_share, updated_at = now() where user_id = p_user_id;
  end if;
  for v_item in select * from jsonb_array_elements(coalesce(p_calendars, '[]'::jsonb)) loop
    if coalesce(v_item ->> 'share_mode', 'busy') not in ('none', 'busy', 'details') then
      raise exception 'BAD_MODE' using errcode = 'P0001', hint = 'Choose nothing, busy only, or details.';
    end if;
    update public.google_calendars
       set selected = coalesce((v_item ->> 'selected')::boolean, selected),
           share_mode = coalesce(v_item ->> 'share_mode', share_mode)
     where user_id = p_user_id and calendar_id = v_item ->> 'calendar_id';
  end loop;
  -- Cached events of calendars that are no longer shown are dropped.
  delete from public.google_event_cache e
   where e.user_id = p_user_id
     and not exists (select 1 from public.google_calendars g
                      where g.user_id = e.user_id and g.calendar_id = e.calendar_id and g.selected);
end;
$$;

-- Removes the connection, calendars, cache and pending OAuth states, and
-- returns the encrypted tokens so the function can revoke them at Google.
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
  return jsonb_build_object('refresh_token_enc', v_conn.refresh_token_enc, 'access_token_enc', v_conn.access_token_enc);
end;
$$;

create or replace function public.gcal_cache_get(p_user_id uuid, p_calendar_id text, p_start timestamptz, p_end timestamptz, p_max_age_seconds integer)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select events from public.google_event_cache
   where user_id = p_user_id and calendar_id = p_calendar_id and window_start = p_start and window_end = p_end
     and fetched_at > now() - make_interval(secs => p_max_age_seconds);
$$;

create or replace function public.gcal_cache_put(p_user_id uuid, p_calendar_id text, p_start timestamptz, p_end timestamptz, p_events jsonb)
returns void
language sql security definer
set search_path = ''
as $$
  insert into public.google_event_cache (user_id, calendar_id, window_start, window_end, events)
  select p_user_id, p_calendar_id, p_start, p_end, p_events
   where exists (select 1 from public.google_calendars
                  where user_id = p_user_id and calendar_id = p_calendar_id and selected)
  on conflict (user_id, calendar_id, window_start, window_end)
  do update set events = excluded.events, fetched_at = now();
$$;

do $$
declare
  f text;
  fns text[] := array[
    'public.gcal_state_create(uuid, text, text)', 'public.gcal_state_consume(text)',
    'public.gcal_save_connection(uuid, text, text[], text, timestamptz, text, jsonb)',
    'public.gcal_context(uuid)', 'public.gcal_get(uuid)',
    'public.gcal_update_tokens(uuid, text, timestamptz, text)', 'public.gcal_mark_revoked(uuid)',
    'public.gcal_update_settings(uuid, boolean, jsonb)', 'public.gcal_disconnect(uuid)',
    'public.gcal_cache_get(uuid, text, timestamptz, timestamptz, integer)',
    'public.gcal_cache_put(uuid, text, timestamptz, timestamptz, jsonb)'];
begin
  foreach f in array fns loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
