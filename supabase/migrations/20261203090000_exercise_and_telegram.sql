-- Phase 2 · Exercise challenge, Telegram linking/logging and reminders
--
-- Rules live here so the website, the Telegram bot and a future mobile app
-- share one implementation:
--
--   remaining(day) = max(0, target(day) + carryover(day) - logged(day))
--   carryover(day + 1) = remaining(day)
--
-- computed per person and per exercise. A missed day carries its full
-- target. Over-completion never becomes credit. Targets are versioned by
-- effective date, so changing a target only affects later days and history is
-- preserved. A "paused" target row (exercise removed) clears the carryover on
-- those days.
--
-- The workout day is the calendar date in the couple's timezone at the moment
-- the person reported the workout (Telegram's message timestamp, not the time
-- the server happened to process it).
--
-- Reps are self-reported. Evidence (a Telegram video reference) is stored as a
-- pointer; the video itself stays in Telegram.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.exercises (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 40),
  slug        text not null check (slug ~ '^[a-z0-9]{1,40}$'),
  created_at  timestamptz not null default now(),
  archived_at timestamptz,
  unique (user_id, slug)
);

create table public.exercise_targets (
  exercise_id    uuid not null references public.exercises (id) on delete cascade,
  couple_id      uuid not null references public.couples (id) on delete cascade,
  effective_from date not null,
  daily_target   integer not null check (daily_target between 0 and 10000),
  paused         boolean not null default false,
  set_at         timestamptz not null default now(),
  primary key (exercise_id, effective_from)
);

create table public.exercise_logs (
  id                  uuid primary key default gen_random_uuid(),
  couple_id           uuid not null references public.couples (id) on delete cascade,
  user_id             uuid not null references auth.users (id) on delete cascade,
  exercise_id         uuid not null references public.exercises (id) on delete cascade,
  workout_date        date not null,
  reps                integer not null check (reps between 1 and 10000),
  occurred_at         timestamptz not null,
  recorded_at         timestamptz not null default now(),
  source              text not null check (source in ('telegram_group', 'telegram_dm', 'web')),
  idempotency_key     text not null unique,
  telegram_chat_id    bigint,
  telegram_message_id bigint,
  evidence            jsonb,
  evidence_chat_id    bigint,
  evidence_message_id bigint,
  self_reported       boolean not null default true,
  replaces_log_id     uuid references public.exercise_logs (id) on delete set null,
  voided_at           timestamptz,
  voided_by           uuid references auth.users (id) on delete set null,
  void_reason         text,
  void_key            text unique
);

create index exercise_logs_user_day_idx on public.exercise_logs (user_id, workout_date);
create index exercise_logs_exercise_day_idx on public.exercise_logs (exercise_id, workout_date) where voided_at is null;
-- One video counts once per exercise (it may cover several exercises).
create unique index exercise_logs_evidence_once
  on public.exercise_logs (exercise_id, evidence_chat_id, evidence_message_id)
  where voided_at is null and evidence_message_id is not null;

create table public.exercise_reminders (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  enabled     boolean not null default true,
  remind_at   time not null default '08:00',
  destination text not null default 'dm' check (destination in ('dm', 'group')),
  updated_at  timestamptz not null default now()
);

create table public.reminder_deliveries (
  user_id      uuid not null references auth.users (id) on delete cascade,
  workout_date date not null,
  status       text not null check (status in ('claimed', 'sent', 'failed')),
  attempts     integer not null default 1,
  claimed_at   timestamptz not null,
  sent_at      timestamptz,
  last_error   text,
  primary key (user_id, workout_date)
);

create table public.telegram_accounts (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  telegram_user_id bigint not null unique,
  username         text,
  first_name       text,
  linked_at        timestamptz not null default now()
);

create table public.telegram_groups (
  couple_id uuid primary key references public.couples (id) on delete cascade,
  chat_id   bigint not null unique,
  title     text,
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now()
);

create table public.telegram_link_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  couple_id  uuid not null references public.couples (id) on delete cascade,
  purpose    text not null check (purpose in ('account', 'group')),
  code_hash  bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);

create table public.telegram_updates (
  update_id   bigint primary key,
  status      text not null check (status in ('processing', 'done')),
  claimed_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table public.telegram_dm_sessions (
  telegram_user_id bigint primary key,
  step             text not null,
  data             jsonb not null default '{}'::jsonb,
  expires_at       timestamptz not null
);

-- ---------------------------------------------------------------------------
-- RLS: members read their couple's exercise data; every write goes through
-- the functions below. Telegram internals are not exposed to the API at all.
-- ---------------------------------------------------------------------------

alter table public.exercises            enable row level security;
alter table public.exercise_targets     enable row level security;
alter table public.exercise_logs        enable row level security;
alter table public.exercise_reminders   enable row level security;
alter table public.reminder_deliveries  enable row level security;
alter table public.telegram_accounts    enable row level security;
alter table public.telegram_groups      enable row level security;
alter table public.telegram_link_codes  enable row level security;
alter table public.telegram_updates     enable row level security;
alter table public.telegram_dm_sessions enable row level security;

revoke all on public.exercises, public.exercise_targets, public.exercise_logs,
  public.exercise_reminders, public.reminder_deliveries, public.telegram_accounts,
  public.telegram_groups, public.telegram_link_codes, public.telegram_updates,
  public.telegram_dm_sessions
from anon, authenticated;

grant select on public.exercises, public.exercise_targets, public.exercise_logs,
  public.exercise_reminders, public.telegram_groups to authenticated;
grant select (user_id, username, first_name, linked_at) on public.telegram_accounts to authenticated;

create policy "exercises: couple members read" on public.exercises
  for select to authenticated using (public.is_couple_member(couple_id));
create policy "exercise_targets: couple members read" on public.exercise_targets
  for select to authenticated using (public.is_couple_member(couple_id));
create policy "exercise_logs: couple members read" on public.exercise_logs
  for select to authenticated using (public.is_couple_member(couple_id));
create policy "exercise_reminders: own" on public.exercise_reminders
  for select to authenticated using (user_id = auth.uid());
create policy "telegram_accounts: own" on public.telegram_accounts
  for select to authenticated using (user_id = auth.uid());
create policy "telegram_groups: couple members read" on public.telegram_groups
  for select to authenticated using (public.is_couple_member(couple_id));

-- ---------------------------------------------------------------------------
-- Core helpers
-- ---------------------------------------------------------------------------

create or replace function public.couple_today(p_couple_id uuid, p_at timestamptz default now())
returns date
language sql stable security definer
set search_path = ''
as $$
  select (p_at at time zone c.timezone)::date from public.couples c where c.id = p_couple_id;
$$;

-- "Sit-ups", "situps", "sit ups" and "situp" all match the same exercise.
create or replace function public.exercise_slug(p_name text)
returns text
language sql immutable
set search_path = ''
as $$
  select regexp_replace(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]', '', 'g'), 's$', '');
$$;

-- Balances for every exercise of one person on one day.
create or replace function public.exercise_balances(p_user_id uuid, p_day date)
returns table (
  exercise_id uuid, name text, slug text, archived boolean,
  daily_target integer, carryover integer, logged integer, remaining integer
)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_ex record;
  v_day record;
  v_carry integer;
  v_start date;
begin
  if auth.uid() is not null and not public.is_partner_or_self(p_user_id) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;

  for v_ex in
    select e.* from public.exercises e where e.user_id = p_user_id order by e.created_at, e.name
  loop
    select min(t.effective_from) into v_start from public.exercise_targets t where t.exercise_id = v_ex.id;
    continue when v_start is null or v_start > p_day;

    v_carry := 0;
    for v_day in
      select d::date as day, t.daily_target as target, coalesce(t.paused, true) as paused,
             coalesce((select sum(l.reps) from public.exercise_logs l
                        where l.exercise_id = v_ex.id and l.workout_date = d::date
                          and l.voided_at is null), 0)::integer as done
        from generate_series(v_start, p_day, interval '1 day') d
        left join lateral (
          select tt.daily_target, tt.paused from public.exercise_targets tt
           where tt.exercise_id = v_ex.id and tt.effective_from <= d::date
           order by tt.effective_from desc limit 1) t on true
       order by d
    loop
      if v_day.paused then
        v_carry := 0;
      end if;
      if v_day.day = p_day then
        exercise_id  := v_ex.id;
        name         := v_ex.name;
        slug         := v_ex.slug;
        archived     := v_ex.archived_at is not null;
        daily_target := case when v_day.paused then 0 else v_day.target end;
        carryover    := v_carry;
        logged       := v_day.done;
        remaining    := greatest(0, daily_target + v_carry - v_day.done);
        return next;
      elsif not v_day.paused then
        v_carry := greatest(0, v_day.target + v_carry - v_day.done);
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.exercise_balances_json(p_user_id uuid, p_day date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb)
    from public.exercise_balances(p_user_id, p_day) b
   where not b.archived;
$$;

-- Inserts one log, or returns the existing one for the same idempotency key.
create or replace function public._record_exercise_log(
  p_user_id uuid,
  p_exercise_id uuid,
  p_reps integer,
  p_occurred_at timestamptz,
  p_source text,
  p_idempotency_key text,
  p_telegram_chat_id bigint default null,
  p_telegram_message_id bigint default null,
  p_evidence jsonb default null,
  p_replaces_log_id uuid default null,
  p_workout_date date default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ex public.exercises;
  v_couple uuid;
  v_occurred timestamptz := least(coalesce(p_occurred_at, now()), now() + interval '5 minutes');
  v_day date;
  v_id uuid;
  v_existing public.exercise_logs;
begin
  select * into v_ex from public.exercises where id = p_exercise_id;
  select couple_id into v_couple from public.couple_members where user_id = p_user_id;

  -- A person can only ever log against their own exercise record.
  if v_ex.id is null or v_ex.user_id <> p_user_id or v_ex.couple_id is distinct from v_couple then
    raise exception 'That exercise is not on your list.' using errcode = '42501';
  end if;
  if v_ex.archived_at is not null then
    raise exception '% has been removed from your list.', v_ex.name using errcode = '22023';
  end if;
  if p_reps is null or p_reps < 1 or p_reps > 10000 then
    raise exception 'Reps must be a whole number from 1 to 10000.' using errcode = '22023';
  end if;

  v_day := coalesce(p_workout_date, public.couple_today(v_couple, v_occurred));

  begin
    insert into public.exercise_logs (
      couple_id, user_id, exercise_id, workout_date, reps, occurred_at, source, idempotency_key,
      telegram_chat_id, telegram_message_id, evidence, evidence_chat_id, evidence_message_id, replaces_log_id)
    values (
      v_couple, p_user_id, v_ex.id, v_day, p_reps, v_occurred, p_source, p_idempotency_key,
      p_telegram_chat_id, p_telegram_message_id, p_evidence,
      nullif(p_evidence ->> 'chat_id', '')::bigint, nullif(p_evidence ->> 'message_id', '')::bigint,
      p_replaces_log_id)
    on conflict (idempotency_key) do nothing
    returning id into v_id;
  exception when unique_violation then
    raise exception 'That video is already counted for %. Use /undo first if you meant to change it.', v_ex.name
      using errcode = '23505';
  end;

  if v_id is null then
    select * into v_existing from public.exercise_logs where idempotency_key = p_idempotency_key;
    if v_existing.user_id <> p_user_id then
      raise exception 'Duplicate request.' using errcode = '23505';
    end if;
    return jsonb_build_object('log_id', v_existing.id, 'duplicate', true, 'workout_date', v_existing.workout_date,
                              'exercise_id', v_existing.exercise_id, 'exercise_name', v_ex.name, 'reps', v_existing.reps);
  end if;

  return jsonb_build_object('log_id', v_id, 'duplicate', false, 'workout_date', v_day,
                            'exercise_id', v_ex.id, 'exercise_name', v_ex.name, 'reps', p_reps);
end;
$$;

-- Voids one log (idempotent per p_void_key) and optionally records a
-- corrected replacement on the same workout day. Balances are derived from
-- non-voided logs, so every affected later day is recalculated automatically.
create or replace function public._void_exercise_log(
  p_user_id uuid, p_log_id uuid, p_void_key text, p_reason text, p_new_reps integer default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_log public.exercise_logs;
  v_prior public.exercise_logs;
  v_new jsonb;
begin
  select * into v_prior from public.exercise_logs where void_key = p_void_key;
  if v_prior.id is not null and v_prior.user_id <> p_user_id then
    raise exception 'You can only correct your own check-ins.' using errcode = '42501';
  end if;
  if v_prior.id is not null then
    return jsonb_build_object('log_id', v_prior.id, 'duplicate', true, 'workout_date', v_prior.workout_date,
      'replacement', (select to_jsonb(r) from public.exercise_logs r where r.replaces_log_id = v_prior.id limit 1));
  end if;

  select * into v_log from public.exercise_logs where id = p_log_id for update;
  if v_log.id is null or v_log.user_id <> p_user_id then
    raise exception 'You can only correct your own check-ins.' using errcode = '42501';
  end if;
  if v_log.voided_at is not null then
    raise exception 'That check-in was already removed.' using errcode = '22023';
  end if;

  update public.exercise_logs
     set voided_at = now(), voided_by = p_user_id, void_reason = p_reason, void_key = p_void_key
   where id = v_log.id;

  if p_new_reps is not null and p_new_reps > 0 then
    v_new := public._record_exercise_log(
      p_user_id, v_log.exercise_id, p_new_reps, v_log.occurred_at, v_log.source, 'fix:' || v_log.id,
      v_log.telegram_chat_id, v_log.telegram_message_id, v_log.evidence, v_log.id, v_log.workout_date);
  end if;

  return jsonb_build_object('log_id', v_log.id, 'duplicate', false, 'workout_date', v_log.workout_date,
                            'replacement', v_new);
end;
$$;

-- ---------------------------------------------------------------------------
-- Website RPCs (signed-in members; always act on auth.uid())
-- ---------------------------------------------------------------------------

create or replace function public._require_member()
returns uuid
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_couple uuid := public.current_couple_id();
begin
  if auth.uid() is null or v_couple is null then
    raise exception 'Join a couple space first.' using errcode = '42501';
  end if;
  return v_couple;
end;
$$;

create or replace function public.add_my_exercise(p_name text, p_daily_target integer)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_slug text := public.exercise_slug(p_name);
  v_today date := public.couple_today(v_couple);
  v_ex public.exercises;
begin
  if v_slug = '' then
    raise exception 'Give the exercise a name with letters or numbers.' using errcode = '22023';
  end if;
  if p_daily_target is null or p_daily_target < 1 or p_daily_target > 10000 then
    raise exception 'Daily target must be from 1 to 10000.' using errcode = '22023';
  end if;

  select * into v_ex from public.exercises where user_id = auth.uid() and slug = v_slug for update;
  if v_ex.id is not null and v_ex.archived_at is null then
    raise exception 'You already have %.', v_ex.name using errcode = '23505';
  end if;

  if v_ex.id is null then
    insert into public.exercises (couple_id, user_id, name, slug)
    values (v_couple, auth.uid(), btrim(p_name), v_slug)
    returning * into v_ex;
  else
    update public.exercises set archived_at = null, name = btrim(p_name), couple_id = v_couple
     where id = v_ex.id returning * into v_ex;
  end if;

  insert into public.exercise_targets (exercise_id, couple_id, effective_from, daily_target, paused)
  values (v_ex.id, v_couple, v_today, p_daily_target, false)
  on conflict (exercise_id, effective_from)
  do update set daily_target = excluded.daily_target, paused = false, set_at = now();

  return to_jsonb(v_ex);
end;
$$;

-- Target changes start tomorrow, so today's schedule and all history stay as
-- they were. Exception: on the day an exercise is first added, fixing the
-- target applies to today (there is no history yet).
create or replace function public.set_my_exercise_target(p_exercise_id uuid, p_daily_target integer)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_from date;
  v_first date;
begin
  if not exists (select 1 from public.exercises where id = p_exercise_id and user_id = auth.uid() and archived_at is null) then
    raise exception 'That exercise is not on your list.' using errcode = '42501';
  end if;
  if p_daily_target is null or p_daily_target < 1 or p_daily_target > 10000 then
    raise exception 'Daily target must be from 1 to 10000.' using errcode = '22023';
  end if;

  select min(effective_from) into v_first from public.exercise_targets where exercise_id = p_exercise_id;
  v_from := case when v_first = v_today then v_today else v_today + 1 end;

  insert into public.exercise_targets (exercise_id, couple_id, effective_from, daily_target, paused)
  values (p_exercise_id, v_couple, v_from, p_daily_target, false)
  on conflict (exercise_id, effective_from)
  do update set daily_target = excluded.daily_target, paused = false, set_at = now();

  return jsonb_build_object('exercise_id', p_exercise_id, 'daily_target', p_daily_target, 'effective_from', v_from);
end;
$$;

create or replace function public.archive_my_exercise(p_exercise_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_tomorrow date := public.couple_today(v_couple) + 1;
begin
  update public.exercises set archived_at = now()
   where id = p_exercise_id and user_id = auth.uid() and archived_at is null;
  if not found then
    raise exception 'That exercise is not on your list.' using errcode = '42501';
  end if;
  insert into public.exercise_targets (exercise_id, couple_id, effective_from, daily_target, paused)
  values (p_exercise_id, v_couple, v_tomorrow, 0, true)
  on conflict (exercise_id, effective_from) do update set daily_target = 0, paused = true, set_at = now();
end;
$$;

create or replace function public.set_my_reminder(p_enabled boolean, p_remind_at time, p_destination text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.exercise_reminders;
begin
  perform public._require_member();
  if p_destination not in ('dm', 'group') then
    raise exception 'Choose DM or group.' using errcode = '22023';
  end if;
  insert into public.exercise_reminders (user_id, enabled, remind_at, destination)
  values (auth.uid(), coalesce(p_enabled, true), coalesce(p_remind_at, '08:00'), p_destination)
  on conflict (user_id) do update
    set enabled = excluded.enabled, remind_at = excluded.remind_at,
        destination = excluded.destination, updated_at = now()
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.log_my_exercise(p_exercise_id uuid, p_reps integer, p_client_key text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  if p_client_key is null or char_length(p_client_key) not between 8 and 80 then
    raise exception 'Missing request key.' using errcode = '22023';
  end if;
  return public._record_exercise_log(auth.uid(), p_exercise_id, p_reps, now(), 'web',
                                     'web:' || auth.uid() || ':' || p_client_key);
end;
$$;

create or replace function public.correct_my_exercise_log(p_log_id uuid, p_new_reps integer)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  if p_new_reps is null or p_new_reps < 0 or p_new_reps > 10000 then
    raise exception 'Reps must be from 0 to 10000 (0 removes the check-in).' using errcode = '22023';
  end if;
  return public._void_exercise_log(auth.uid(), p_log_id, 'webfix:' || p_log_id,
    case when p_new_reps = 0 then 'removed on website' else 'corrected on website' end,
    nullif(p_new_reps, 0));
end;
$$;

create or replace function public.create_telegram_link_code(p_purpose text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text := '';
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if p_purpose not in ('account', 'group') then
    raise exception 'Unknown link type.' using errcode = '22023';
  end if;
  for i in 0..7 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;

  -- Only the newest code of each kind works.
  update public.telegram_link_codes set expires_at = least(expires_at, now())
   where user_id = auth.uid() and purpose = p_purpose and used_at is null;

  insert into public.telegram_link_codes (user_id, couple_id, purpose, code_hash, expires_at)
  values (auth.uid(), v_couple, p_purpose, extensions.digest(v_code, 'sha256'), v_expires);

  return jsonb_build_object('code', v_code, 'purpose', p_purpose, 'expires_at', v_expires);
end;
$$;

create or replace function public.unlink_my_telegram()
returns void
language sql security definer
set search_path = ''
as $$
  delete from public.telegram_accounts where user_id = auth.uid();
$$;

create or replace function public.unlink_couple_telegram_group()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.telegram_groups where couple_id = public._require_member();
end;
$$;

-- Everything the exercise page needs for both partners in one call.
create or replace function public.get_exercise_overview(p_day date default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_day date := coalesce(p_day, v_today);
begin
  return jsonb_build_object(
    'today', v_today,
    'day', v_day,
    'timezone', (select timezone from public.couples where id = v_couple),
    'group', (select jsonb_build_object('title', g.title, 'linked_at', g.linked_at)
                from public.telegram_groups g where g.couple_id = v_couple),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'is_me', m.user_id = auth.uid(),
        'display_name', p.display_name,
        'avatar_emoji', p.avatar_emoji,
        'telegram_linked', exists (select 1 from public.telegram_accounts ta where ta.user_id = m.user_id),
        'telegram_username', case when m.user_id = auth.uid()
          then (select ta.username from public.telegram_accounts ta where ta.user_id = m.user_id) end,
        'reminder', case when m.user_id = auth.uid()
          then (select to_jsonb(r) from public.exercise_reminders r where r.user_id = m.user_id) end,
        'balances', public.exercise_balances_json(m.user_id, v_day),
        'recent_logs', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'id', l.id, 'exercise_id', l.exercise_id, 'exercise_name', e.name,
                   'workout_date', l.workout_date, 'reps', l.reps, 'occurred_at', l.occurred_at,
                   'source', l.source, 'has_video', l.evidence_message_id is not null,
                   'voided', l.voided_at is not null, 'replaces_log_id', l.replaces_log_id)
                 order by l.occurred_at desc, l.recorded_at desc)
            from (select * from public.exercise_logs
                   where user_id = m.user_id and workout_date > v_day - 14 and workout_date <= v_day
                   order by occurred_at desc, recorded_at desc limit 30) l
            join public.exercises e on e.id = l.exercise_id), '[]'::jsonb)
      ) order by m.joined_at), '[]'::jsonb)
      from public.couple_members m
      left join public.profiles p on p.id = m.user_id
      where m.couple_id = v_couple)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Telegram bot RPCs (service role only; called by the telegram-webhook
-- function after it has verified Telegram's secret header)
-- ---------------------------------------------------------------------------

-- Resolves and verifies who is talking, and where. A workout is only accepted
-- from a linked Telegram account, in that person's own DM with the bot or in
-- the group linked to their couple.
create or replace function public._tg_actor(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_couple uuid;
  v_group bigint;
begin
  select user_id into v_user from public.telegram_accounts where telegram_user_id = p_telegram_user_id;
  if v_user is null then
    raise exception 'NOT_LINKED' using errcode = 'P0001',
      hint = 'Your Telegram account is not linked yet. On the website open Exercise → Link Telegram.';
  end if;
  select couple_id into v_couple from public.couple_members where user_id = v_user;
  if v_couple is null then
    raise exception 'NO_COUPLE' using errcode = 'P0001', hint = 'Join a couple space on the website first.';
  end if;

  if p_chat_type = 'private' then
    if p_chat_id <> p_telegram_user_id then
      raise exception 'WRONG_CHAT' using errcode = 'P0001', hint = 'Use your own chat with the bot.';
    end if;
  elsif p_chat_type in ('group', 'supergroup') then
    select chat_id into v_group from public.telegram_groups where couple_id = v_couple;
    if v_group is distinct from p_chat_id then
      raise exception 'WRONG_CHAT' using errcode = 'P0001',
        hint = 'This group is not linked to your couple space.';
    end if;
  else
    raise exception 'WRONG_CHAT' using errcode = 'P0001', hint = 'This chat type is not supported.';
  end if;

  return jsonb_build_object(
    'user_id', v_user,
    'couple_id', v_couple,
    'chat_kind', case when p_chat_type = 'private' then 'dm' else 'group' end,
    'display_name', (select display_name from public.profiles where id = v_user),
    'today', public.couple_today(v_couple));
end;
$$;

create or replace function public.tg_claim_update(p_update_id bigint)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_claimed bigint;
begin
  insert into public.telegram_updates (update_id, status) values (p_update_id, 'processing')
  on conflict (update_id) do update
    set status = 'processing', claimed_at = now()
    where public.telegram_updates.status = 'processing'
      and public.telegram_updates.claimed_at < now() - interval '2 minutes'
  returning update_id into v_claimed;
  return v_claimed is not null;
end;
$$;

create or replace function public.tg_finish_update(p_update_id bigint, p_ok boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_ok then
    update public.telegram_updates set status = 'done', finished_at = now() where update_id = p_update_id;
  else
    -- Let Telegram's retry process it again; logging itself is idempotent.
    delete from public.telegram_updates where update_id = p_update_id and status = 'processing';
  end if;
  delete from public.telegram_updates where status = 'done' and finished_at < now() - interval '7 days';
end;
$$;

create or replace function public.tg_link_account(
  p_code text, p_telegram_user_id bigint, p_username text, p_first_name text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.telegram_link_codes;
  v_other uuid;
begin
  select * into v_code from public.telegram_link_codes
   where code_hash = extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256') and purpose = 'account'
   for update;
  if v_code.id is null or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'BAD_CODE' using errcode = 'P0001',
      hint = 'That code is invalid, used or expired. Make a new one on the website (codes last 10 minutes).';
  end if;

  select user_id into v_other from public.telegram_accounts where telegram_user_id = p_telegram_user_id;
  if v_other is not null and v_other <> v_code.user_id then
    raise exception 'TAKEN' using errcode = 'P0001',
      hint = 'This Telegram account is linked to someone else. They can unlink it on the website.';
  end if;

  insert into public.telegram_accounts (user_id, telegram_user_id, username, first_name)
  values (v_code.user_id, p_telegram_user_id, p_username, p_first_name)
  on conflict (user_id) do update
    set telegram_user_id = excluded.telegram_user_id, username = excluded.username,
        first_name = excluded.first_name, linked_at = now();

  update public.telegram_link_codes set used_at = now() where id = v_code.id;
  return jsonb_build_object('user_id', v_code.user_id,
    'display_name', (select display_name from public.profiles where id = v_code.user_id));
end;
$$;

create or replace function public.tg_link_group(
  p_code text, p_telegram_user_id bigint, p_chat_id bigint, p_chat_title text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.telegram_link_codes;
  v_sender uuid;
  v_other uuid;
begin
  select * into v_code from public.telegram_link_codes
   where code_hash = extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256') and purpose = 'group'
   for update;
  if v_code.id is null or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'BAD_CODE' using errcode = 'P0001',
      hint = 'That code is invalid, used or expired. Make a new group code on the website.';
  end if;

  -- The person posting the code must be the person who created it.
  select user_id into v_sender from public.telegram_accounts where telegram_user_id = p_telegram_user_id;
  if v_sender is distinct from v_code.user_id then
    raise exception 'NOT_OWNER' using errcode = 'P0001',
      hint = 'Link your own Telegram account first (DM me), then post your group code here yourself.';
  end if;

  select couple_id into v_other from public.telegram_groups where chat_id = p_chat_id;
  if v_other is not null and v_other <> v_code.couple_id then
    raise exception 'TAKEN' using errcode = 'P0001', hint = 'This group is already linked to another couple space.';
  end if;

  insert into public.telegram_groups (couple_id, chat_id, title, linked_by)
  values (v_code.couple_id, p_chat_id, p_chat_title, v_code.user_id)
  on conflict (couple_id) do update
    set chat_id = excluded.chat_id, title = excluded.title, linked_by = excluded.linked_by, linked_at = now();

  update public.telegram_link_codes set used_at = now() where id = v_code.id;
  return jsonb_build_object('couple_id', v_code.couple_id,
    'couple_name', (select name from public.couples where id = v_code.couple_id));
end;
$$;

-- Telegram upgrades groups to supergroups with a new chat id.
create or replace function public.tg_group_migrated(p_old_chat_id bigint, p_new_chat_id bigint)
returns void
language sql security definer
set search_path = ''
as $$
  update public.telegram_groups set chat_id = p_new_chat_id where chat_id = p_old_chat_id;
$$;

create or replace function public.tg_context(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public._tg_actor(p_telegram_user_id, p_chat_id, p_chat_type);
begin
  return v_actor || jsonb_build_object(
    'balances', public.exercise_balances_json((v_actor ->> 'user_id')::uuid, (v_actor ->> 'today')::date));
end;
$$;

create or replace function public.tg_log(
  p_telegram_user_id bigint,
  p_chat_id bigint,
  p_chat_type text,
  p_message_id bigint,
  p_message_date timestamptz,
  p_exercise text,
  p_reps integer,
  p_evidence jsonb,
  p_idempotency_key text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public._tg_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_user uuid := (v_actor ->> 'user_id')::uuid;
  v_ex uuid;
  v_result jsonb;
begin
  if p_exercise ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_ex := p_exercise::uuid;
  else
    select id into v_ex from public.exercises
     where user_id = v_user and slug = public.exercise_slug(p_exercise) and archived_at is null;
  end if;
  if v_ex is null then
    raise exception 'UNKNOWN_EXERCISE' using errcode = 'P0001',
      hint = coalesce('Your exercises: ' || (select string_agg(e.name, ', ' order by e.created_at)
                        from public.exercises e where e.user_id = v_user and e.archived_at is null)
                      || '. Add more on the website.', 'Add your exercises on the website first.');
  end if;

  v_result := public._record_exercise_log(
    v_user, v_ex, p_reps, p_message_date,
    case when p_chat_type = 'private' then 'telegram_dm' else 'telegram_group' end,
    p_idempotency_key, p_chat_id, p_message_id, p_evidence);

  return v_result || jsonb_build_object(
    'display_name', v_actor ->> 'display_name',
    'balances', public.exercise_balances_json(v_user, (v_result ->> 'workout_date')::date));
end;
$$;

-- /undo: removes the sender's most recent check-in from today.
create or replace function public.tg_undo_last(
  p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text, p_message_id bigint
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public._tg_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_user uuid := (v_actor ->> 'user_id')::uuid;
  v_key text := 'tgundo:' || p_chat_id || ':' || p_message_id;
  v_log public.exercise_logs;
  v_result jsonb;
begin
  select * into v_log from public.exercise_logs where void_key = v_key;
  if v_log.id is null then
    select * into v_log from public.exercise_logs
     where user_id = v_user and voided_at is null and workout_date = (v_actor ->> 'today')::date
     order by occurred_at desc, recorded_at desc limit 1;
    if v_log.id is null then
      raise exception 'NOTHING_TO_UNDO' using errcode = 'P0001', hint = 'You have no check-ins today to undo.';
    end if;
  end if;

  v_result := public._void_exercise_log(v_user, v_log.id, v_key, 'undo in Telegram');
  return v_result || jsonb_build_object(
    'display_name', v_actor ->> 'display_name',
    'exercise_name', (select name from public.exercises where id = v_log.exercise_id),
    'reps', v_log.reps,
    'balances', public.exercise_balances_json(v_user, (v_actor ->> 'today')::date));
end;
$$;

-- In the group, /today shows both partners; in a DM, only the sender.
create or replace function public.tg_balance(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public._tg_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_today date := (v_actor ->> 'today')::date;
begin
  return jsonb_build_object('today', v_today, 'people', (
    select jsonb_agg(jsonb_build_object(
             'display_name', p.display_name,
             'is_sender', m.user_id = (v_actor ->> 'user_id')::uuid,
             'balances', public.exercise_balances_json(m.user_id, v_today)) order by m.joined_at)
      from public.couple_members m
      left join public.profiles p on p.id = m.user_id
     where m.couple_id = (v_actor ->> 'couple_id')::uuid
       and (p_chat_type <> 'private' or m.user_id = (v_actor ->> 'user_id')::uuid)));
end;
$$;

create or replace function public.tg_session_get(p_telegram_user_id bigint)
returns jsonb
language sql security definer
set search_path = ''
as $$
  delete from public.telegram_dm_sessions where expires_at <= now();
  select to_jsonb(s) from public.telegram_dm_sessions s where s.telegram_user_id = p_telegram_user_id;
$$;

create or replace function public.tg_session_set(p_telegram_user_id bigint, p_step text, p_data jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_step is null then
    delete from public.telegram_dm_sessions where telegram_user_id = p_telegram_user_id;
    return;
  end if;
  insert into public.telegram_dm_sessions (telegram_user_id, step, data, expires_at)
  values (p_telegram_user_id, p_step, coalesce(p_data, '{}'::jsonb), now() + interval '30 minutes')
  on conflict (telegram_user_id) do update
    set step = excluded.step, data = excluded.data, expires_at = excluded.expires_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reminders (service role; called by the send-reminders function on a
-- schedule). Each person gets at most one reminder per workout day, sent
-- within three hours after their chosen local time.
-- ---------------------------------------------------------------------------

create or replace function public.claim_due_reminders(p_now timestamptz default now(), p_limit integer default 200)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_row record;
begin
  for v_row in
    with due as (
      select r.user_id, r.destination, c.id as couple_id,
             (p_now at time zone c.timezone)::date as local_day,
             ta.telegram_user_id, g.chat_id as group_chat_id, p.display_name
        from public.exercise_reminders r
        join public.couple_members m on m.user_id = r.user_id
        join public.couples c on c.id = m.couple_id
        join public.telegram_accounts ta on ta.user_id = r.user_id
        left join public.telegram_groups g on g.couple_id = c.id
        left join public.profiles p on p.id = r.user_id
       where r.enabled
         and (p_now at time zone c.timezone) >= (p_now at time zone c.timezone)::date + r.remind_at
         and (p_now at time zone c.timezone) <  (p_now at time zone c.timezone)::date + r.remind_at + interval '3 hours'
         and exists (select 1 from public.exercises e where e.user_id = r.user_id and e.archived_at is null)
       limit p_limit
    ), claimed as (
      insert into public.reminder_deliveries as d (user_id, workout_date, status, claimed_at)
      select user_id, local_day, 'claimed', p_now from due
      on conflict (user_id, workout_date) do update
        set status = 'claimed', attempts = d.attempts + 1, claimed_at = p_now
        where (d.status = 'failed' and d.attempts < 3)
           or (d.status = 'claimed' and d.claimed_at < p_now - interval '10 minutes')
      returning d.user_id, d.workout_date
    )
    select due.*, claimed.workout_date from due join claimed on claimed.user_id = due.user_id
  loop
    v_out := v_out || jsonb_build_object(
      'user_id', v_row.user_id,
      'workout_date', v_row.workout_date,
      'display_name', v_row.display_name,
      'destination', case when v_row.destination = 'group' and v_row.group_chat_id is not null then 'group' else 'dm' end,
      'chat_id', case when v_row.destination = 'group' and v_row.group_chat_id is not null
                      then v_row.group_chat_id else v_row.telegram_user_id end,
      'telegram_user_id', v_row.telegram_user_id,
      'balances', public.exercise_balances_json(v_row.user_id, v_row.workout_date));
  end loop;
  return v_out;
end;
$$;

create or replace function public.finish_reminder(p_user_id uuid, p_workout_date date, p_ok boolean, p_error text default null)
returns void
language sql security definer
set search_path = ''
as $$
  update public.reminder_deliveries
     set status = case when p_ok then 'sent' else 'failed' end,
         sent_at = case when p_ok then now() end,
         last_error = left(p_error, 500)
   where user_id = p_user_id and workout_date = p_workout_date;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

do $$
declare
  f text;
  web text[] := array[
    'public.add_my_exercise(text, integer)',
    'public.set_my_exercise_target(uuid, integer)',
    'public.archive_my_exercise(uuid)',
    'public.set_my_reminder(boolean, time, text)',
    'public.log_my_exercise(uuid, integer, text)',
    'public.correct_my_exercise_log(uuid, integer)',
    'public.create_telegram_link_code(text)',
    'public.unlink_my_telegram()',
    'public.unlink_couple_telegram_group()',
    'public.get_exercise_overview(date)',
    'public.exercise_balances(uuid, date)',
    'public.exercise_balances_json(uuid, date)',
    'public.couple_today(uuid, timestamptz)'];
  service text[] := array[
    'public.tg_claim_update(bigint)',
    'public.tg_finish_update(bigint, boolean)',
    'public.tg_link_account(text, bigint, text, text)',
    'public.tg_link_group(text, bigint, bigint, text)',
    'public.tg_group_migrated(bigint, bigint)',
    'public.tg_context(bigint, bigint, text)',
    'public.tg_log(bigint, bigint, text, bigint, timestamptz, text, integer, jsonb, text)',
    'public.tg_undo_last(bigint, bigint, text, bigint)',
    'public.tg_balance(bigint, bigint, text)',
    'public.tg_session_get(bigint)',
    'public.tg_session_set(bigint, text, jsonb)',
    'public.claim_due_reminders(timestamptz, integer)',
    'public.finish_reminder(uuid, date, boolean, text)'];
  internal text[] := array[
    'public._record_exercise_log(uuid, uuid, integer, timestamptz, text, text, bigint, bigint, jsonb, uuid, date)',
    'public._void_exercise_log(uuid, uuid, text, text, integer)',
    'public._require_member()',
    'public._tg_actor(bigint, bigint, text)'];
begin
  foreach f in array web || service || internal loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array web loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array service loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
