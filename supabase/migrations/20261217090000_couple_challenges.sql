-- Couple ecosystem: couple challenges (invite → accept → active →
-- completed / expired), achievements (personal and couple), events
-- (date-boxed EXP multiplier and a featured challenge) and a combined hub.
--
-- Principles
--   * Progress is computed from the real logs on read; the browser only
--     creates, accepts, declines or cancels. Completing a challenge pays each
--     partner EXP once (ledger source_key 'couple:<id>').
--   * Privacy: the hub shows each partner's level, form and active days
--     (already visible on the companion). Minutes, steps and reps for the
--     week show only for you, or for a partner who shares their health
--     summary; "together" totals only when both are visible. Progress inside
--     a couple challenge is shown to both, since both agreed to it.
--   * Events are added by the owner (SQL editor / service role) only.
--
-- Rollback:
--   drop function if exists public.get_couple_hub, public.create_couple_challenge,
--     public.respond_couple_challenge, public.cancel_couple_challenge, public._couple_sync,
--     public._achievements_sync, public._fitness_range_progress, public._couple_challenge_json;
--   drop table if exists public.achievement_unlocks, public.achievements, public.couple_challenges, public.fitness_events;
--   delete from public.fitness_rules where key = 'couple_challenge';
--   then restore _fitness_day_multiplier / _fitness_extra_awards / delete_my_health_data
--   from 20261216090000_fitness_companion.sql.

insert into public.fitness_rules (key, amount, description) values
  ('couple_challenge', 50, 'A couple challenge completed (each partner)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.fitness_events (
  id                 uuid primary key default gen_random_uuid(),
  key                text not null unique check (key ~ '^[a-z0-9_-]{1,40}$'),
  name               text not null check (char_length(name) between 1 and 60),
  description        text not null default '',
  emoji              text not null default '🎉',
  couple_id          uuid references public.couples (id) on delete cascade,  -- null = everyone
  starts_on          date not null,
  ends_on            date not null,
  exp_multiplier     numeric(3, 2) not null default 1 check (exp_multiplier between 1 and 2),
  challenge_title    text check (char_length(challenge_title) between 1 and 60),
  challenge_kind     text check (challenge_kind in ('reps', 'seconds', 'minutes', 'steps', 'active_days')),
  challenge_activity text check (challenge_activity ~ '^[a-z0-9]{1,40}$'),
  challenge_mode     text check (challenge_mode in ('together', 'each')),
  challenge_target   integer check (challenge_target between 1 and 2000000),
  challenge_days     smallint check (challenge_days between 1 and 30),
  created_at         timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 62),
  check (challenge_title is null or (challenge_kind is not null and challenge_activity is not null
         and challenge_mode is not null and challenge_target is not null and challenge_days is not null))
);

create table public.couple_challenges (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references public.couples (id) on delete cascade,
  created_by   uuid not null references auth.users (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 60),
  kind         text not null check (kind in ('reps', 'seconds', 'minutes', 'steps', 'active_days')),
  activity     text not null check (activity ~ '^[a-z0-9]{1,40}$'),  -- 'any' = any activity
  mode         text not null check (mode in ('together', 'each')),
  target       integer not null check (target between 1 and 2000000),
  days         smallint not null check (days between 1 and 30),
  status       text not null default 'invited'
               check (status in ('invited', 'active', 'completed', 'expired', 'declined', 'cancelled')),
  event_id     uuid references public.fitness_events (id) on delete set null,
  created_on   date not null,
  starts_on    date,
  ends_on      date,
  completed_on date,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index couple_challenges_couple_status_idx on public.couple_challenges (couple_id, status);

create table public.achievements (
  key         text primary key,
  scope       text not null check (scope in ('person', 'couple')),
  name        text not null,
  description text not null,
  emoji       text not null,
  sort        smallint not null default 0
);

insert into public.achievements (key, scope, name, description, emoji, sort) values
  ('first_move',     'person', 'First move',        'Logged your first workout or activity.',          '👟', 1),
  ('streak_7',       'person', 'Week streak',       'Active 7 days in a row (rest days count as kept).', '🔥', 2),
  ('habit_20',       'person', 'Habit formed',      'Active on 20 of the last 30 days.',               '🧱', 3),
  ('challenger_10',  'person', 'Challenger',        'Finished 10 daily challenges.',                   '🎯', 4),
  ('comeback',       'person', 'Comeback',          'Came back after a break. Welcome back!',          '🌈', 5),
  ('level_10',       'person', 'Level 10',          'Reached level 10.',                               '⭐', 6),
  ('level_50',       'person', 'Level 50',          'Reached level 50.',                               '🌟', 7),
  ('level_100',      'person', 'Level 100',         'Reached level 100.',                              '💫', 8),
  ('form_fit',       'person', 'Fit form',          'Xiaobaobao reached Fit.',                         '🏃', 9),
  ('form_buff',      'person', 'Buff form',         'Xiaobaobao reached Buff.',                        '💪', 10),
  ('form_strong',    'person', 'Strong form',       'Xiaobaobao reached Strong.',                      '🏋️', 11),
  ('form_legendary', 'person', 'Legendary form',    'Xiaobaobao reached Legendary.',                   '👑', 12),
  ('team_first',     'couple', 'Team effort',       'Finished your first couple challenge.',           '💞', 1),
  ('team_five',      'couple', 'Dream team',        'Finished 5 couple challenges.',                   '🏅', 2),
  ('side_by_side',   'couple', 'Side by side',      'Both active on the same day, 7 times.',           '🤝', 3),
  ('fit_together',   'couple', 'Fit together',      'Both Xiaobaobaos reached Fit.',                   '🎽', 4),
  ('combined_100',   'couple', 'Combined level 100', 'Your levels add up to 100.',                     '🏔️', 5);

create table public.achievement_unlocks (
  id          bigserial primary key,
  couple_id   uuid not null references public.couples (id) on delete cascade,
  user_id     uuid references auth.users (id) on delete cascade,  -- null for couple achievements
  achievement text not null references public.achievements (key),
  unlocked_at timestamptz not null default now()
);
create unique index achievement_unlocks_person_idx on public.achievement_unlocks (user_id, achievement) where user_id is not null;
create unique index achievement_unlocks_couple_idx on public.achievement_unlocks (couple_id, achievement) where user_id is null;

alter table public.fitness_events      enable row level security;
alter table public.couple_challenges   enable row level security;
alter table public.achievements        enable row level security;
alter table public.achievement_unlocks enable row level security;
revoke all on public.fitness_events, public.couple_challenges, public.achievements, public.achievement_unlocks
from anon, authenticated;
-- Everything is read through get_couple_hub().

-- ---------------------------------------------------------------------------
-- Progress over a date range, from the logs ('any' = every activity)
-- ---------------------------------------------------------------------------

create or replace function public._fitness_range_progress(p_user_id uuid, p_from date, p_to date, p_kind text, p_activity text)
returns numeric
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_from is null or p_to is null or p_to < p_from then 0
    when p_kind = 'active_days' then
      (select count(*) from (
         select workout_date from public.exercise_logs
          where user_id = p_user_id and voided_at is null and workout_date between p_from and p_to
         union
         select log_date from public.activity_logs
          where user_id = p_user_id and voided_at is null and log_date between p_from and p_to) d)
    when p_kind = 'reps' then
      coalesce((select sum(l.reps) from public.exercise_logs l join public.exercises x on x.id = l.exercise_id
                 where l.user_id = p_user_id and l.voided_at is null and l.workout_date between p_from and p_to
                   and (p_activity = 'any' or x.slug = p_activity)), 0)
      + coalesce((select sum(a.amount) from public.activity_logs a
                   where a.user_id = p_user_id and a.voided_at is null and a.log_date between p_from and p_to
                     and a.unit = 'reps' and (p_activity = 'any' or a.activity = p_activity)), 0)
    when p_kind = 'seconds' then
      coalesce((select sum(case a.unit when 'seconds' then a.amount when 'minutes' then a.amount * 60 end)
                  from public.activity_logs a
                 where a.user_id = p_user_id and a.voided_at is null and a.log_date between p_from and p_to
                   and (p_activity = 'any' or a.activity = p_activity)), 0)
    when p_kind = 'minutes' then
      coalesce((select sum(case a.unit when 'minutes' then a.amount when 'seconds' then a.amount / 60.0 end)
                  from public.activity_logs a
                 where a.user_id = p_user_id and a.voided_at is null and a.log_date between p_from and p_to
                   and (p_activity = 'any' or a.activity = p_activity)), 0)
    when p_kind = 'steps' then
      coalesce((select sum(a.amount) from public.activity_logs a
                 where a.user_id = p_user_id and a.voided_at is null and a.log_date between p_from and p_to
                   and a.unit = 'steps'), 0)
    else 0
  end;
$$;

-- ---------------------------------------------------------------------------
-- Achievements (checked whenever the hub or a companion is synced)
-- ---------------------------------------------------------------------------

create or replace function public._achievements_sync(p_couple_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_today date := public.couple_today(p_couple_id);
  v_m record;
  v_keys text[];
  v_levels integer := 0;
  v_fit integer := 0;
  v_members integer := 0;
  v_done integer;
  v_same integer;
begin
  for v_m in
    select m.user_id,
           coalesce((select sum(amount) from public.fitness_exp_ledger l where l.user_id = m.user_id), 0)::integer as total,
           coalesce(c.ascensions, 0) as ascensions,
           coalesce((select rank from public.fitness_forms f where f.key = c.highest_form), 0) as form_rank
      from public.couple_members m
      left join public.fitness_companions c on c.user_id = m.user_id
     where m.couple_id = p_couple_id
  loop
    v_members := v_members + 1;
    v_keys := '{}';
    declare
      v_level integer := case when v_m.ascensions > 0 then 300 else public.fitness_level_for(v_m.total) end;
      v_active30 integer := public._fitness_range_progress(v_m.user_id, v_today - 29, v_today, 'active_days', 'any');
    begin
      v_levels := v_levels + public.fitness_level_for(v_m.total);
      if v_m.form_rank >= 1 then v_fit := v_fit + 1; end if;
      if exists (select 1 from public.exercise_logs where user_id = v_m.user_id and voided_at is null)
         or exists (select 1 from public.activity_logs where user_id = v_m.user_id and voided_at is null) then
        v_keys := array_append(v_keys, 'first_move');
      end if;
      if exists (select 1 from public.fitness_exp_ledger where user_id = v_m.user_id and source_key like 'streak:%') then
        v_keys := array_append(v_keys, 'streak_7');
      end if;
      if v_active30 >= 20 then v_keys := array_append(v_keys, 'habit_20'); end if;
      if (select count(*) from public.fitness_exp_ledger where user_id = v_m.user_id and source_key like 'challenge:%') >= 10 then
        v_keys := array_append(v_keys, 'challenger_10');
      end if;
      if exists (select 1 from public.fitness_exp_ledger where user_id = v_m.user_id and source_key like 'back:%') then
        v_keys := array_append(v_keys, 'comeback');
      end if;
      if v_level >= 10 then v_keys := array_append(v_keys, 'level_10'); end if;
      if v_level >= 50 then v_keys := array_append(v_keys, 'level_50'); end if;
      if v_level >= 100 then v_keys := array_append(v_keys, 'level_100'); end if;
      if v_m.form_rank >= 1 then v_keys := array_append(v_keys, 'form_fit'); end if;
      if v_m.form_rank >= 2 then v_keys := array_append(v_keys, 'form_buff'); end if;
      if v_m.form_rank >= 3 then v_keys := array_append(v_keys, 'form_strong'); end if;
      if v_m.form_rank >= 4 then v_keys := array_append(v_keys, 'form_legendary'); end if;
    end;
    insert into public.achievement_unlocks (couple_id, user_id, achievement)
    select p_couple_id, v_m.user_id, k from unnest(v_keys) k
    on conflict do nothing;
  end loop;

  if v_members < 2 then return; end if;
  v_keys := '{}';
  select count(*) into v_done from public.couple_challenges where couple_id = p_couple_id and status = 'completed';
  if v_done >= 1 then v_keys := array_append(v_keys, 'team_first'); end if;
  if v_done >= 5 then v_keys := array_append(v_keys, 'team_five'); end if;
  -- Days on which every member was active (all time).
  select count(*) into v_same from (
    select d from (
      select m.user_id, l.workout_date as d from public.couple_members m
        join public.exercise_logs l on l.user_id = m.user_id and l.voided_at is null where m.couple_id = p_couple_id
      union
      select m.user_id, a.log_date from public.couple_members m
        join public.activity_logs a on a.user_id = m.user_id and a.voided_at is null where m.couple_id = p_couple_id) x
    group by d having count(distinct user_id) >= v_members) y;
  if v_same >= 7 then v_keys := array_append(v_keys, 'side_by_side'); end if;
  if v_fit >= v_members then v_keys := array_append(v_keys, 'fit_together'); end if;
  if v_levels >= 100 then v_keys := array_append(v_keys, 'combined_100'); end if;
  insert into public.achievement_unlocks (couple_id, user_id, achievement)
  select p_couple_id, null, k from unnest(v_keys) k
  on conflict do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- Settling challenges: expire old invites, complete or expire active ones.
-- ---------------------------------------------------------------------------

create or replace function public._couple_sync(p_couple_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_today date := public.couple_today(p_couple_id);
  v_ch public.couple_challenges;
  v_sum numeric;
  v_min numeric;
  v_members integer;
begin
  perform pg_advisory_xact_lock(hashtext('couple-fitness:' || p_couple_id::text));
  update public.couple_challenges set status = 'expired', updated_at = now()
   where couple_id = p_couple_id and status = 'invited' and created_on < v_today - 3;

  for v_ch in select * from public.couple_challenges where couple_id = p_couple_id and status = 'active' loop
    select coalesce(sum(p), 0), coalesce(min(p), 0), count(*) into v_sum, v_min, v_members from (
      select public._fitness_range_progress(m.user_id, v_ch.starts_on, least(v_ch.ends_on, v_today), v_ch.kind, v_ch.activity) as p
        from public.couple_members m where m.couple_id = p_couple_id) x;
    if (v_ch.mode = 'together' and v_sum >= v_ch.target) or (v_ch.mode = 'each' and v_members >= 2 and v_min >= v_ch.target) then
      update public.couple_challenges set status = 'completed', completed_on = least(v_today, v_ch.ends_on), updated_at = now()
       where id = v_ch.id;
    elsif v_today > v_ch.ends_on then
      update public.couple_challenges set status = 'expired', updated_at = now() where id = v_ch.id;
    end if;
  end loop;

  perform public._achievements_sync(p_couple_id);
end;
$$;

-- Replaces the hooks from the fitness migration.
create or replace function public._fitness_extra_awards(p_user_id uuid, p_couple_id uuid, p_since date)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._couple_sync(p_couple_id);
  insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason, detail)
  select p_user_id, c.completed_on, 'couple:' || c.id, public._fitness_rule('couple_challenge'),
         'Couple challenge: ' || c.title, jsonb_build_object('challenge_id', c.id)
    from public.couple_challenges c
   where c.couple_id = p_couple_id and c.status = 'completed' and c.completed_on >= p_since
  on conflict (user_id, source_key) do nothing;
end;
$$;

create or replace function public._fitness_day_multiplier(p_couple_id uuid, p_day date)
returns numeric
language sql stable security definer
set search_path = ''
as $$
  select coalesce(max(exp_multiplier), 1) from public.fitness_events
   where (couple_id is null or couple_id = p_couple_id) and p_day between starts_on and ends_on;
$$;

-- ---------------------------------------------------------------------------
-- The hub
-- ---------------------------------------------------------------------------

create or replace function public._couple_challenge_json(p_ch public.couple_challenges, p_me uuid, p_today date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_ch.id, 'title', p_ch.title, 'kind', p_ch.kind, 'activity', p_ch.activity, 'mode', p_ch.mode,
    'target', p_ch.target, 'days', p_ch.days, 'status', p_ch.status, 'starts_on', p_ch.starts_on, 'ends_on', p_ch.ends_on,
    'completed_on', p_ch.completed_on, 'created_on', p_ch.created_on,
    'mine', p_ch.created_by = p_me,
    'can_respond', p_ch.status = 'invited' and p_ch.created_by <> p_me,
    'days_left', case when p_ch.status = 'active' then p_ch.ends_on - p_today + 1 end,
    'event', (select jsonb_build_object('name', e.name, 'emoji', e.emoji) from public.fitness_events e where e.id = p_ch.event_id),
    'exp', public._fitness_rule('couple_challenge'),
    'progress', case when p_ch.starts_on is null then '[]'::jsonb else (
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'is_me', m.user_id = p_me,
        'name', (select display_name from public.profiles where id = m.user_id),
        'value', round(public._fitness_range_progress(m.user_id, p_ch.starts_on,
                       least(p_ch.ends_on, coalesce(p_ch.completed_on, p_today), p_today), p_ch.kind, p_ch.activity), 1))
        order by (m.user_id = p_me) desc, m.joined_at)
      from public.couple_members m where m.couple_id = p_ch.couple_id) end);
$$;

create or replace function public.get_couple_hub()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_me uuid := auth.uid();
  v_today date := public.couple_today(v_couple);
  v_members jsonb;
  v_all_visible boolean;
begin
  perform public._couple_sync(v_couple);

  select jsonb_agg(x.j order by x.is_me desc, x.joined_at), bool_and(x.visible)
    into v_members, v_all_visible
  from (
    select m.user_id = v_me as is_me, m.joined_at,
           (m.user_id = v_me or (public._health_share(m.user_id)).share_summary) as visible,
           jsonb_build_object(
             'user_id', m.user_id,
             'is_me', m.user_id = v_me,
             'name', (select display_name from public.profiles where id = m.user_id),
             'level', public.fitness_level_for(coalesce((select sum(amount) from public.fitness_exp_ledger l where l.user_id = m.user_id), 0)::integer),
             'form', coalesce((select jsonb_build_object('key', f.key, 'name', f.name) from public.fitness_companions c
                                 join public.fitness_forms f on f.key = c.highest_form where c.user_id = m.user_id),
                              jsonb_build_object('key', 'normal', 'name', 'Normal')),
             'active_days_week', public._fitness_range_progress(m.user_id, v_today - 6, v_today, 'active_days', 'any'),
             'shared', m.user_id = v_me or (public._health_share(m.user_id)).share_summary,
             'week', case when m.user_id = v_me or (public._health_share(m.user_id)).share_summary then jsonb_build_object(
               'minutes', round(public._fitness_range_progress(m.user_id, v_today - 6, v_today, 'minutes', 'any')),
               'steps', public._fitness_range_progress(m.user_id, v_today - 6, v_today, 'steps', 'any'),
               'reps', public._fitness_range_progress(m.user_id, v_today - 6, v_today, 'reps', 'any')) end
           ) as j
      from public.couple_members m where m.couple_id = v_couple
  ) x;

  return jsonb_build_object(
    'today', v_today,
    'members', coalesce(v_members, '[]'::jsonb),
    'has_partner', jsonb_array_length(coalesce(v_members, '[]'::jsonb)) >= 2,
    'together', jsonb_build_object(
      'combined_level', (select sum((j ->> 'level')::int) from jsonb_array_elements(v_members) j),
      'both_active_days_week', (
        select count(*) from generate_series(v_today - 6, v_today, interval '1 day') g(d)
         where (select count(*) from public.couple_members m where m.couple_id = v_couple
                  and public._fitness_range_progress(m.user_id, g.d::date, g.d::date, 'active_days', 'any') > 0)
               = (select count(*) from public.couple_members m where m.couple_id = v_couple)
           and (select count(*) from public.couple_members m where m.couple_id = v_couple) >= 2),
      'visible', coalesce(v_all_visible, false),
      'week', case when coalesce(v_all_visible, false) then jsonb_build_object(
        'minutes', (select sum((j -> 'week' ->> 'minutes')::numeric) from jsonb_array_elements(v_members) j),
        'steps', (select sum((j -> 'week' ->> 'steps')::numeric) from jsonb_array_elements(v_members) j),
        'reps', (select sum((j -> 'week' ->> 'reps')::numeric) from jsonb_array_elements(v_members) j)) end),
    'challenges', coalesce((select jsonb_agg(public._couple_challenge_json(c, v_me, v_today)
                                             order by (c.status in ('invited', 'active')) desc, c.created_at desc)
      from (select * from public.couple_challenges where couple_id = v_couple
             order by (status in ('invited', 'active')) desc, created_at desc limit 12) c), '[]'::jsonb),
    'achievements', (select jsonb_agg(jsonb_build_object(
        'key', a.key, 'scope', a.scope, 'name', a.name, 'description', a.description, 'emoji', a.emoji,
        'unlocked', case when a.scope = 'couple' then (
            select jsonb_build_object('couple', public.couple_today(v_couple, u.unlocked_at)) from public.achievement_unlocks u
             where u.couple_id = v_couple and u.user_id is null and u.achievement = a.key)
          else (select jsonb_object_agg(case when u.user_id = v_me then 'me' else 'partner' end, public.couple_today(v_couple, u.unlocked_at))
                  from public.achievement_unlocks u join public.couple_members m on m.user_id = u.user_id and m.couple_id = v_couple
                 where u.achievement = a.key) end) order by a.scope desc, a.sort)
      from public.achievements a),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'description', e.description, 'emoji', e.emoji,
        'starts_on', e.starts_on, 'ends_on', e.ends_on, 'exp_multiplier', e.exp_multiplier,
        'active', v_today between e.starts_on and e.ends_on,
        'challenge', case when e.challenge_title is not null then jsonb_build_object(
          'title', e.challenge_title, 'kind', e.challenge_kind, 'activity', e.challenge_activity,
          'mode', e.challenge_mode, 'target', e.challenge_target, 'days', e.challenge_days) end) order by e.starts_on)
      from public.fitness_events e
     where (e.couple_id is null or e.couple_id = v_couple) and e.ends_on >= v_today and e.starts_on <= v_today + 30), '[]'::jsonb),
    'reward_exp', public._fitness_rule('couple_challenge')
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Creating and answering challenges
-- ---------------------------------------------------------------------------

create or replace function public.create_couple_challenge(
  p_title text, p_kind text, p_activity text, p_mode text, p_target integer, p_days integer, p_event_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_event public.fitness_events;
  v_slug text;
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_row public.couple_challenges;
begin
  if (select count(*) from public.couple_members where couple_id = v_couple) < 2 then
    raise exception 'Invite your partner first: couple challenges need two.' using errcode = '22023';
  end if;
  perform public._couple_sync(v_couple);

  if p_event_id is not null then
    select * into v_event from public.fitness_events
     where id = p_event_id and (couple_id is null or couple_id = v_couple)
       and v_today between starts_on and ends_on and challenge_title is not null;
    if v_event.id is null then
      raise exception 'That event challenge isn''t available right now.' using errcode = '22023';
    end if;
    v_title := v_event.challenge_title;
    p_kind := v_event.challenge_kind;
    p_activity := v_event.challenge_activity;
    p_mode := v_event.challenge_mode;
    p_target := v_event.challenge_target;
    p_days := v_event.challenge_days;
  end if;

  if p_kind is null or p_kind not in ('reps', 'seconds', 'minutes', 'steps', 'active_days') then
    raise exception 'Choose reps, seconds, minutes, steps or active days.' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('together', 'each') then
    raise exception 'Choose together (combined) or each (both of you).' using errcode = '22023';
  end if;
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'A challenge lasts 1 to 30 days.' using errcode = '22023';
  end if;
  v_slug := case when p_kind = 'active_days' or btrim(coalesce(p_activity, '')) in ('', 'any') then 'any'
                 when p_kind = 'steps' then 'step'
                 else public.exercise_slug(p_activity) end;
  if v_slug is null or v_slug = '' then
    raise exception 'Name the exercise or activity (or leave it empty for any).' using errcode = '22023';
  end if;
  if p_target is null or p_target < 1 or p_target > (case p_kind when 'active_days' then p_days when 'steps' then 2000000
                                                             when 'seconds' then 360000 when 'minutes' then 6000 else 50000 end) then
    raise exception 'That target is out of range.' using errcode = '22023';
  end if;
  if (select count(*) from public.couple_challenges where couple_id = v_couple and status in ('invited', 'active')) >= 3 then
    raise exception 'You have 3 couple challenges going already. Finish or cancel one first.' using errcode = '22023';
  end if;

  insert into public.couple_challenges (couple_id, created_by, title, kind, activity, mode, target, days, event_id, created_on)
  values (v_couple, auth.uid(),
          left(coalesce(v_title, p_target || ' ' || replace(p_kind, '_', ' ') || case when v_slug = 'any' then '' else ' of ' || v_slug end), 60),
          p_kind, v_slug, p_mode, p_target, p_days, v_event.id, v_today)
  returning * into v_row;
  return public._couple_challenge_json(v_row, auth.uid(), v_today);
end;
$$;

-- The partner (not the person who proposed it) accepts or declines.
create or replace function public.respond_couple_challenge(p_id uuid, p_accept boolean)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_row public.couple_challenges;
begin
  perform public._couple_sync(v_couple);
  select * into v_row from public.couple_challenges where id = p_id and couple_id = v_couple for update;
  if v_row.id is null then raise exception 'Challenge not found.' using errcode = '42501'; end if;
  if v_row.status <> 'invited' then raise exception 'That challenge was already answered.' using errcode = '22023'; end if;
  if v_row.created_by = auth.uid() then
    raise exception 'Your partner answers this one.' using errcode = '42501';
  end if;
  if coalesce(p_accept, false) then
    update public.couple_challenges
       set status = 'active', starts_on = v_today, ends_on = v_today + days - 1, updated_at = now()
     where id = p_id returning * into v_row;
  else
    update public.couple_challenges set status = 'declined', updated_at = now() where id = p_id returning * into v_row;
  end if;
  return public._couple_challenge_json(v_row, auth.uid(), v_today);
end;
$$;

-- Withdraw a proposal (its maker) or stop an active challenge (either partner).
create or replace function public.cancel_couple_challenge(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_row public.couple_challenges;
begin
  select * into v_row from public.couple_challenges where id = p_id and couple_id = v_couple for update;
  if v_row.id is null then raise exception 'Challenge not found.' using errcode = '42501'; end if;
  if v_row.status = 'invited' and v_row.created_by <> auth.uid() then
    raise exception 'Decline it instead: only the person who proposed it can withdraw it.' using errcode = '42501';
  end if;
  if v_row.status not in ('invited', 'active') then
    raise exception 'That challenge has already ended.' using errcode = '22023';
  end if;
  update public.couple_challenges set status = 'cancelled', updated_at = now() where id = p_id;
end;
$$;

-- Health data deletion also removes personal achievements (couple ones stay).
create or replace function public.delete_my_health_data(p_confirm text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_confirm is distinct from 'DELETE' then
    raise exception 'Type DELETE to confirm.' using errcode = '22023';
  end if;
  delete from public.food_drafts where user_id = auth.uid();
  delete from public.nutrition_ai_usage where user_id = auth.uid();
  delete from public.food_entries where user_id = auth.uid();
  delete from public.water_logs where user_id = auth.uid();
  delete from public.weight_logs where user_id = auth.uid();
  delete from public.activity_logs where user_id = auth.uid();
  delete from public.nutrition_targets where user_id = auth.uid();
  delete from public.health_sharing where user_id = auth.uid();
  delete from public.health_profiles where user_id = auth.uid();
  delete from public.fitness_exp_ledger where user_id = auth.uid();
  delete from public.daily_challenges where user_id = auth.uid();
  delete from public.custom_challenges where user_id = auth.uid();
  delete from public.fitness_rest_days where user_id = auth.uid();
  delete from public.fitness_inventory where user_id = auth.uid();
  delete from public.fitness_companions where user_id = auth.uid();
  delete from public.achievement_unlocks where user_id = auth.uid();
end;
$$;

revoke all on function public._fitness_range_progress(uuid, date, date, text, text), public._achievements_sync(uuid),
  public._couple_sync(uuid), public._couple_challenge_json(public.couple_challenges, uuid, date),
  public._fitness_extra_awards(uuid, uuid, date), public._fitness_day_multiplier(uuid, date)
from public, anon, authenticated;

revoke all on function public.get_couple_hub(), public.create_couple_challenge(text, text, text, text, integer, integer, uuid),
  public.respond_couple_challenge(uuid, boolean), public.cancel_couple_challenge(uuid), public.delete_my_health_data(text)
from public, anon;
grant execute on function public.get_couple_hub(), public.create_couple_challenge(text, text, text, text, integer, integer, uuid),
  public.respond_couple_challenge(uuid, boolean), public.cancel_couple_challenge(uuid), public.delete_my_health_data(text)
to authenticated;
