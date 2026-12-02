-- Phase 2b · Exercise stats
--
-- One ledger function now produces every day's balance per person and
-- exercise. exercise_balances() (used by the bot, reminders and the website)
-- and the stats below both read from it, so they can never disagree.
--
-- Definitions (per person, per day in the couple's timezone):
--   scheduled day   : at least one of the person's exercises has an active
--                     (non-paused) target that day. Days before anything was
--                     set up, or while everything is removed, are "no goal"
--                     days: they are skipped by rates and streaks.
--   daily completion: average over that day's scheduled exercises of
--                     min(100%, reps logged / that day's own target).
--                     Carryover is NOT part of it (shown separately), so a
--                     day can be 100% complete while older reps are still owed.
--   on time         : every scheduled exercise ended the day with nothing
--                     remaining, i.e. today's target AND any carryover were
--                     cleared that day. Carryover therefore makes the next
--                     day harder to be on time, but never lowers completion.
--   on-time rate    : on-time days / scheduled days over the completed days of
--                     the window (today is shown as "in progress" and counts
--                     only toward the current streak, once it is on time).
--   streaks         : consecutive on-time scheduled days. No-goal days are
--                     skipped (they neither break nor extend a streak). An
--                     unfinished today does not break the current streak.
--
-- Comparing on-time rate and completion, both relative to each person's own
-- goals, keeps the competition fair across different exercises and targets.

create or replace function public.exercise_ledger(p_user_id uuid, p_to date)
returns table (
  exercise_id uuid, name text, archived boolean, day date, scheduled boolean,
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
    continue when v_start is null or v_start > p_to;

    v_carry := 0;
    for v_day in
      select d::date as d, t.daily_target as target, coalesce(t.paused, true) as paused,
             coalesce((select sum(l.reps) from public.exercise_logs l
                        where l.exercise_id = v_ex.id and l.workout_date = d::date
                          and l.voided_at is null), 0)::integer as done
        from generate_series(v_start, p_to, interval '1 day') d
        left join lateral (
          select tt.daily_target, tt.paused from public.exercise_targets tt
           where tt.exercise_id = v_ex.id and tt.effective_from <= d::date
           order by tt.effective_from desc limit 1) t on true
       order by d
    loop
      exercise_id := v_ex.id;
      name        := v_ex.name;
      archived    := v_ex.archived_at is not null;
      day         := v_day.d;
      logged      := v_day.done;
      if v_day.paused then
        -- Removed exercise: nothing due, carryover cleared.
        v_carry      := 0;
        scheduled    := false;
        daily_target := 0;
        carryover    := 0;
        remaining    := 0;
      else
        scheduled    := true;
        daily_target := v_day.target;
        carryover    := v_carry;
        remaining    := greatest(0, v_day.target + v_carry - v_day.done);
        v_carry      := remaining;
      end if;
      return next;
    end loop;
  end loop;
end;
$$;

-- Same signature and results as before, now read from the ledger.
create or replace function public.exercise_balances(p_user_id uuid, p_day date)
returns table (
  exercise_id uuid, name text, slug text, archived boolean,
  daily_target integer, carryover integer, logged integer, remaining integer
)
language sql stable security definer
set search_path = ''
as $$
  select l.exercise_id, l.name, e.slug, l.archived, l.daily_target, l.carryover, l.logged, l.remaining
    from public.exercise_ledger(p_user_id, p_day) l
    join public.exercises e on e.id = l.exercise_id
   where l.day = p_day
   order by e.created_at, e.name;
$$;

-- Stats for one person. Internal: callers must already be authorised.
create or replace function public._exercise_person_stats(p_user_id uuid, p_days integer, p_today date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with ledger as (
    select * from public.exercise_ledger(p_user_id, p_today)
  ),
  days as (
    select l.day,
           bool_or(l.scheduled) as scheduled,
           coalesce(sum(l.daily_target) filter (where l.scheduled), 0)::integer as target,
           coalesce(sum(l.carryover) filter (where l.scheduled), 0)::integer as carryover,
           coalesce(sum(l.logged), 0)::integer as logged,
           coalesce(sum(l.remaining) filter (where l.scheduled), 0)::integer as remaining,
           avg(least(1.0, l.logged::numeric / nullif(l.daily_target, 0))) filter (where l.scheduled) as completion,
           coalesce(bool_and(l.remaining = 0) filter (where l.scheduled), false) as on_time,
           jsonb_agg(jsonb_build_object(
             'exercise_id', l.exercise_id, 'name', l.name, 'scheduled', l.scheduled,
             'daily_target', l.daily_target, 'carryover', l.carryover,
             'logged', l.logged, 'remaining', l.remaining) order by l.name) as exercises
      from ledger l
     group by l.day
  ),
  -- Streak input: scheduled days, with today only once it is on time.
  streak_days as (
    select d.day, d.on_time from days d
     where d.scheduled and (d.day < p_today or d.on_time)
  ),
  grouped as (
    select s.day, s.on_time,
           sum(case when s.on_time then 0 else 1 end) over (order by s.day) as grp
      from streak_days s
  ),
  islands as (
    select g.grp, count(*)::integer as n, max(g.day) as last_day
      from grouped g where g.on_time group by g.grp
  ),
  window_days as (
    select d.* from days d where d.day between p_today - p_days and p_today - 1 and d.scheduled
  ),
  calendar as (
    select c::date as day from generate_series(p_today - p_days, p_today, interval '1 day') c
  )
  select jsonb_build_object(
    'user_id', p_user_id,
    'summary', jsonb_build_object(
      'scheduled_days', (select count(*) from window_days),
      'on_time_days',   (select count(*) from window_days where on_time),
      'on_time_rate',   (select round(avg(case when on_time then 1.0 else 0.0 end), 4) from window_days),
      'avg_completion', (select round(avg(completion), 4) from window_days),
      'total_reps',     (select coalesce(sum(logged), 0) from days where day between p_today - p_days and p_today),
      'current_streak', coalesce((select i.n from islands i
                                   where i.last_day = (select max(s.day) from streak_days s)), 0),
      'longest_streak', coalesce((select max(i.n) from islands i), 0),
      'carryover_today', (select coalesce(carryover, 0) from days where day = p_today)
    ),
    'days', (
      select jsonb_agg(jsonb_build_object(
               'date', c.day,
               'in_progress', c.day = p_today,
               'scheduled', coalesce(d.scheduled, false),
               'target', coalesce(d.target, 0),
               'carryover', coalesce(d.carryover, 0),
               'logged', coalesce(d.logged, 0),
               'remaining', coalesce(d.remaining, 0),
               'completion', round(d.completion, 4),
               'on_time', coalesce(d.scheduled and d.on_time, false),
               'exercises', coalesce(d.exercises, '[]'::jsonb)) order by c.day)
        from calendar c left join days d on d.day = c.day
    ),
    'weekly', coalesce((
      select jsonb_agg(jsonb_build_object('week_start', w.week_start, 'exercise', w.name, 'reps', w.reps)
                       order by w.week_start, w.name)
        from (
          select date_trunc('week', l.workout_date)::date as week_start, e.name, sum(l.reps)::integer as reps
            from public.exercise_logs l
            join public.exercises e on e.id = l.exercise_id
           where l.user_id = p_user_id and l.voided_at is null
             and l.workout_date between p_today - p_days and p_today
           group by 1, 2
        ) w), '[]'::jsonb)
  );
$$;

create or replace function public._exercise_couple_stats(p_couple_id uuid, p_days integer, p_today date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'today', p_today,
    'days', p_days,
    'window_from', p_today - p_days,
    'window_to', p_today - 1,
    'timezone', (select timezone from public.couples where id = p_couple_id),
    'members', coalesce((
      select jsonb_agg(
               public._exercise_person_stats(m.user_id, p_days, p_today)
               || jsonb_build_object('display_name', p.display_name, 'avatar_emoji', p.avatar_emoji,
                                     'is_me', m.user_id = auth.uid())
               order by m.joined_at)
        from public.couple_members m
        left join public.profiles p on p.id = m.user_id
       where m.couple_id = p_couple_id), '[]'::jsonb));
$$;

-- Website / app entry point: always the caller's own couple, always "today"
-- in the couple's timezone. Windows: 7 or 30 completed days.
create or replace function public.get_exercise_stats(p_days integer default 7)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
begin
  if p_days not in (7, 30) then
    raise exception 'Choose a 7-day or 30-day view.' using errcode = '22023';
  end if;
  return public._exercise_couple_stats(v_couple, p_days, public.couple_today(v_couple));
end;
$$;

revoke execute on function
  public.exercise_ledger(uuid, date),
  public._exercise_person_stats(uuid, integer, date),
  public._exercise_couple_stats(uuid, integer, date),
  public.get_exercise_stats(integer)
from public, anon, authenticated;

grant execute on function public.exercise_ledger(uuid, date) to authenticated, service_role;
grant execute on function public.get_exercise_stats(integer) to authenticated;
grant execute on function public._exercise_couple_stats(uuid, integer, date) to service_role;
