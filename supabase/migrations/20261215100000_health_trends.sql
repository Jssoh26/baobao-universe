-- Health trends for the dashboard: calories eaten and burned, macros, water,
-- exercise, weight and "days on target", by hour, day, week, month or year.
--
-- Computed on read from the raw logs (nothing is stored or overwritten).
-- A bucket with no logs returns null, never 0, so the page can show "not
-- logged" in grey. Averages are over the days that have data. Dates are the
-- couple's local dates (log_date / workout_date are already local).
--
-- The partner sees a person's trends only if that person shares their daily
-- summary; weight only if they share weight.
--
-- Rollback:
--   drop function if exists public.get_health_trends(text, uuid, date), public._health_daily(uuid, date, date);

-- One row per calendar day for one person.
create or replace function public._health_daily(p_user_id uuid, p_from date, p_to date)
returns table (
  day date, kcal numeric, protein_g numeric, carbs_g numeric, fat_g numeric, food_entries integer,
  target_kcal numeric, target_protein numeric, budget_kcal numeric,
  burned_kcal numeric, exercise_min numeric, active boolean, water_ml numeric, weight_kg numeric
)
language sql stable security definer
set search_path = ''
as $$
  with days as (
    select d::date as day from generate_series(p_from, p_to, interval '1 day') d
  ),
  food as (
    select e.log_date as day, sum(i.calories) as kcal, sum(i.protein_g) as protein_g, sum(i.carbs_g) as carbs_g,
           sum(i.fat_g) as fat_g, count(distinct e.id)::int as entries
      from public.food_entries e join public.food_items i on i.entry_id = e.id
     where e.user_id = p_user_id and e.deleted_at is null and e.log_date between p_from and p_to
     group by e.log_date
  ),
  reps as (
    select l.workout_date as day,
           sum(public.exercise_kcal(x.slug, l.reps, public._weight_on(p_user_id, l.workout_date))) as kcal
      from public.exercise_logs l join public.exercises x on x.id = l.exercise_id
     where l.user_id = p_user_id and l.voided_at is null and l.workout_date between p_from and p_to
     group by l.workout_date
  ),
  acts as (
    select a.log_date as day,
           sum(public.activity_kcal(a.activity, a.unit, a.amount, public._weight_on(p_user_id, a.log_date))) as kcal,
           sum(case a.unit when 'minutes' then a.amount when 'seconds' then a.amount / 60.0 end) as minutes
      from public.activity_logs a
     where a.user_id = p_user_id and a.voided_at is null and a.log_date between p_from and p_to
     group by a.log_date
  ),
  water as (
    select w.log_date as day, sum(w.ml) as ml from public.water_logs w
     where w.user_id = p_user_id and w.log_date between p_from and p_to group by w.log_date
  ),
  counts as (
    select coalesce((select count_exercise from public.health_profiles where user_id = p_user_id), false) as counting
  )
  select d.day, round(f.kcal), round(f.protein_g, 1), round(f.carbs_g, 1), round(f.fat_g, 1), f.entries,
         t.calories, t.protein_g,
         t.calories + case when (select counting from counts) then coalesce(round(r.kcal), 0) + coalesce(round(a.kcal), 0) else 0 end,
         case when r.day is not null or a.day is not null then round(coalesce(r.kcal, 0) + coalesce(a.kcal, 0)) end,
         round(a.minutes, 1),
         r.day is not null or a.day is not null,
         w.ml,
         (select wl.weight_kg from public.weight_logs wl where wl.user_id = p_user_id and wl.log_date = d.day)
    from days d
    left join food f on f.day = d.day
    left join reps r on r.day = d.day
    left join acts a on a.day = d.day
    left join water w on w.day = d.day
    left join lateral (
      select nt.calories, nt.protein_g from public.nutrition_targets nt
       where nt.user_id = p_user_id and nt.effective_from <= d.day
       order by nt.effective_from desc limit 1) t on true
   order by d.day;
$$;

create or replace function public.get_health_trends(p_range text default 'day', p_user_id uuid default null, p_date date default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_tz text := (select timezone from public.couples where id = v_couple);
  v_user uuid := coalesce(p_user_id, auth.uid());
  v_me boolean := v_user = auth.uid();
  v_share public.health_sharing;
  v_summary boolean;
  v_weight boolean;
  v_day date := least(coalesce(p_date, v_today), v_today);
  v_from date;
  v_first date;
  v_unit text;
  v_buckets jsonb;
  v_days jsonb;
  v_hours jsonb;
begin
  if not exists (select 1 from public.couple_members where couple_id = v_couple and user_id = v_user) then
    raise exception 'You can only see your own couple''s trends.' using errcode = '42501';
  end if;
  if p_range not in ('hour', 'day', 'week', 'month', 'year') then
    raise exception 'Unknown range.' using errcode = '22023';
  end if;
  v_share := public._health_share(v_user);
  v_summary := v_me or v_share.share_summary;
  v_weight := v_me or v_share.share_weight;
  if not v_summary and not v_weight then
    return jsonb_build_object('range', p_range, 'user_id', v_user, 'is_me', v_me, 'today', v_today,
      'visible', false, 'display_name', (select display_name from public.profiles where id = v_user));
  end if;

  if p_range = 'hour' then
    v_hours := (
      with hours as (select generate_series(0, 23) as hour),
      food as (
        select extract(hour from e.eaten_at at time zone v_tz)::int as hour, sum(i.calories) as kcal, sum(i.protein_g) as protein_g
          from public.food_entries e join public.food_items i on i.entry_id = e.id
         where e.user_id = v_user and e.deleted_at is null and e.log_date = v_day group by 1),
      burn as (
        select hour, sum(kcal) as kcal from (
          select extract(hour from l.occurred_at at time zone v_tz)::int as hour,
                 public.exercise_kcal(x.slug, l.reps, public._weight_on(v_user, v_day)) as kcal
            from public.exercise_logs l join public.exercises x on x.id = l.exercise_id
           where l.user_id = v_user and l.voided_at is null and l.workout_date = v_day
          union all
          select extract(hour from a.recorded_at at time zone v_tz)::int,
                 public.activity_kcal(a.activity, a.unit, a.amount, public._weight_on(v_user, v_day))
            from public.activity_logs a where a.user_id = v_user and a.voided_at is null and a.log_date = v_day) b
         group by hour),
      water as (
        select extract(hour from w.recorded_at at time zone v_tz)::int as hour, sum(w.ml) as ml
          from public.water_logs w where w.user_id = v_user and w.log_date = v_day group by 1)
      select jsonb_agg(jsonb_build_object('hour', h.hour, 'kcal', round(f.kcal), 'protein_g', round(f.protein_g, 1),
               'burned_kcal', round(b.kcal), 'water_ml', w.ml) order by h.hour)
        from hours h left join food f on f.hour = h.hour left join burn b on b.hour = h.hour left join water w on w.hour = h.hour);
    v_days := (select jsonb_agg(to_jsonb(d)) from public._health_daily(v_user, v_day, v_day) d);
    return jsonb_build_object('range', 'hour', 'date', v_day, 'today', v_today, 'timezone', v_tz,
      'user_id', v_user, 'is_me', v_me, 'visible', true, 'can_see', jsonb_build_object('summary', v_summary, 'weight', v_weight),
      'display_name', (select display_name from public.profiles where id = v_user),
      'hours', case when v_summary then v_hours end,
      'days', case when v_summary then v_days end);
  end if;

  v_unit := case p_range when 'day' then 'day' when 'week' then 'week' when 'month' then 'month' else 'year' end;
  if p_range = 'day' then
    v_from := v_day - 6;
  elsif p_range = 'week' then
    v_from := date_trunc('week', v_day)::date - 12 * 7;
  elsif p_range = 'month' then
    v_from := (date_trunc('month', v_day) - interval '11 months')::date;
  else
    select least(
        (select min(log_date) from public.food_entries where user_id = v_user and deleted_at is null),
        (select min(workout_date) from public.exercise_logs where user_id = v_user and voided_at is null),
        (select min(log_date) from public.activity_logs where user_id = v_user and voided_at is null),
        (select min(log_date) from public.weight_logs where user_id = v_user))
      into v_first;
    v_from := greatest(date_trunc('year', coalesce(v_first, v_day))::date,
                       (date_trunc('year', v_day) - interval '9 years')::date);
  end if;
  v_day := case when p_range = 'day' then v_day else least(v_today, v_day) end;

  with daily as (
    select d.*, date_trunc(v_unit, d.day)::date as bucket from public._health_daily(v_user, v_from, v_day) d
  ),
  b as (
    select bucket,
           count(*) as days,
           count(*) filter (where kcal is not null) as food_days,
           round(avg(kcal)) as kcal_avg,
           round(avg(protein_g), 1) as protein_avg,
           round(avg(carbs_g), 1) as carbs_avg,
           round(avg(fat_g), 1) as fat_avg,
           round(avg(target_kcal)) as target_avg,
           round(avg(target_protein)) as target_protein_avg,
           round(avg(budget_kcal) filter (where kcal is not null)) as budget_avg,
           count(*) filter (where kcal is not null and budget_kcal is not null and kcal <= budget_kcal * 1.05) as on_target_days,
           count(*) filter (where kcal is not null and budget_kcal is not null and kcal > budget_kcal * 1.05) as over_days,
           count(*) filter (where kcal is not null and budget_kcal is null) as no_target_days,
           count(*) filter (where protein_g is not null and target_protein > 0 and protein_g >= target_protein) as protein_goal_days,
           count(*) filter (where active) as active_days,
           round(avg(burned_kcal)) as burned_avg,
           round(sum(burned_kcal)) as burned_total,
           round(sum(exercise_min)) as exercise_min_total,
           round(avg(water_ml)) as water_avg,
           count(*) filter (where water_ml is not null) as water_days,
           round(avg(weight_kg), 1) as weight_avg,
           count(*) filter (where weight_kg is not null) as weigh_ins
      from daily group by bucket
  )
  select jsonb_agg(jsonb_build_object(
           'start', bucket, 'days', days, 'food_days', food_days,
           'kcal', case when v_summary then kcal_avg end,
           'protein_g', case when v_summary then protein_avg end,
           'carbs_g', case when v_summary then carbs_avg end,
           'fat_g', case when v_summary then fat_avg end,
           'target_kcal', case when v_summary then target_avg end,
           'target_protein_g', case when v_summary then target_protein_avg end,
           'budget_kcal', case when v_summary then budget_avg end,
           'on_target_days', case when v_summary then on_target_days end,
           'over_days', case when v_summary then over_days end,
           'no_target_days', case when v_summary then no_target_days end,
           'protein_goal_days', case when v_summary then protein_goal_days end,
           'active_days', case when v_summary then active_days end,
           'burned_kcal', case when v_summary then burned_avg end,
           'burned_total', case when v_summary then burned_total end,
           'exercise_min', case when v_summary then exercise_min_total end,
           'water_ml', case when v_summary then water_avg end,
           'water_days', case when v_summary then water_days end,
           'weight_kg', case when v_weight then weight_avg end,
           'weigh_ins', case when v_weight then weigh_ins end) order by bucket)
    into v_buckets from b;

  -- Daily rows (up to a year) for the patterns section.
  select jsonb_agg(jsonb_build_object(
           'date', d.day,
           'kcal', case when v_summary then d.kcal end, 'protein_g', case when v_summary then d.protein_g end,
           'budget_kcal', case when v_summary then d.budget_kcal end,
           'burned_kcal', case when v_summary then d.burned_kcal end, 'active', case when v_summary then d.active end,
           'water_ml', case when v_summary then d.water_ml end,
           'weight_kg', case when v_weight then d.weight_kg end) order by d.day)
    into v_days
    from public._health_daily(v_user, greatest(v_from, v_day - 365), v_day) d;

  return jsonb_build_object('range', p_range, 'unit', v_unit, 'from', v_from, 'to', v_day, 'today', v_today,
    'timezone', v_tz, 'user_id', v_user, 'is_me', v_me, 'visible', true,
    'can_see', jsonb_build_object('summary', v_summary, 'weight', v_weight),
    'display_name', (select display_name from public.profiles where id = v_user),
    'buckets', v_buckets, 'days', v_days);
end;
$$;

revoke all on function public._health_daily(uuid, date, date) from public, anon, authenticated;
revoke all on function public.get_health_trends(text, uuid, date) from public, anon;
grant execute on function public.get_health_trends(text, uuid, date) to authenticated;
