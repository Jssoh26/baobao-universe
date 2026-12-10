-- Exercise: month-by-month trend for the Stats tab.
--
-- For each member of the caller's couple, for each of the last N months
-- (the current month included, in the couple's timezone):
--   reps            all reps logged that month (any exercise, voided excluded)
--   by_exercise     the same split per exercise (the website estimates
--                   calories burned from it)
--   scheduled_days  days with a goal, finished days only (today excluded)
--   on_time_days    of those, days finished with nothing remaining
--   on_time_rate    on_time_days / scheduled_days (null with no goal days)
--   avg_completion  average daily completion over those days (max 100%/day)
-- The day rules are exactly the Stats tab's (see 20261204090000_exercise_stats).

create or replace function public._exercise_person_monthly(p_user_id uuid, p_from date, p_today date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with months as (
    select m::date as month
      from generate_series(p_from, date_trunc('month', p_today)::date, interval '1 month') m
  ),
  days as (
    select l.day,
           bool_or(l.scheduled) as scheduled,
           avg(least(1.0, l.logged::numeric / nullif(l.daily_target, 0))) filter (where l.scheduled) as completion,
           coalesce(bool_and(l.remaining = 0) filter (where l.scheduled), false) as on_time
      from public.exercise_ledger(p_user_id, p_today) l
     where l.day >= p_from
     group by l.day
  ),
  goal_months as (
    select date_trunc('month', d.day)::date as month,
           count(*)::integer as scheduled_days,
           count(*) filter (where d.on_time)::integer as on_time_days,
           round(avg(d.completion), 4) as avg_completion
      from days d
     where d.scheduled and d.day < p_today
     group by 1
  ),
  rep_rows as (
    select date_trunc('month', l.workout_date)::date as month, e.name, sum(l.reps)::integer as reps
      from public.exercise_logs l
      join public.exercises e on e.id = l.exercise_id
     where l.user_id = p_user_id and l.voided_at is null
       and l.workout_date between p_from and p_today
     group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'month', m.month,
           'in_progress', m.month = date_trunc('month', p_today)::date,
           'reps', coalesce((select sum(r.reps) from rep_rows r where r.month = m.month), 0),
           'by_exercise', coalesce((select jsonb_agg(jsonb_build_object('exercise', r.name, 'reps', r.reps) order by r.name)
                                      from rep_rows r where r.month = m.month), '[]'::jsonb),
           'scheduled_days', coalesce(g.scheduled_days, 0),
           'on_time_days', coalesce(g.on_time_days, 0),
           'on_time_rate', case when coalesce(g.scheduled_days, 0) > 0
                                then round(g.on_time_days::numeric / g.scheduled_days, 4) end,
           'avg_completion', g.avg_completion) order by m.month), '[]'::jsonb)
    from months m
    left join goal_months g on g.month = m.month;
$$;

create or replace function public.get_exercise_monthly(p_months integer default 12)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_from date;
begin
  if p_months is null or p_months < 1 or p_months > 24 then
    raise exception 'Choose between 1 and 24 months.' using errcode = '22023';
  end if;
  v_from := (date_trunc('month', v_today) - make_interval(months => p_months - 1))::date;
  return jsonb_build_object(
    'today', v_today,
    'from', v_from,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', m.user_id,
               'display_name', p.display_name,
               'avatar_emoji', p.avatar_emoji,
               'is_me', m.user_id = auth.uid(),
               'months', public._exercise_person_monthly(m.user_id, v_from, v_today))
               order by m.joined_at)
        from public.couple_members m
        left join public.profiles p on p.id = m.user_id
       where m.couple_id = v_couple), '[]'::jsonb));
end;
$$;

revoke execute on function public._exercise_person_monthly(uuid, date, date), public.get_exercise_monthly(integer)
  from public, anon, authenticated;
grant execute on function public.get_exercise_monthly(integer) to authenticated;
