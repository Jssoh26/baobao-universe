-- Health profiles, nutrition targets, and food / weight / water / activity logs.
--
-- Privacy: every row is visible only to its owner (RLS). A partner sees
-- nothing unless the owner turns on a sharing switch, and then only through
-- the RPCs below, which check the switch on every call.
--
-- Trust: the browser and the bots never send totals, targets or calories
-- burned. Targets are calculated here (Mifflin-St Jeor), totals are summed
-- here, and calories burned come from exercise_kcal()/activity_kcal() here.
-- Unknown nutrients stay NULL (unknown), never 0.
--
-- Days are calendar days in the couple's timezone (couple_today()).
--
-- Rollback (nothing existing is changed by this file):
--   drop function if exists public.get_health_day, public.get_my_health, public.save_my_health_profile,
--     public.set_my_targets, public.use_calculated_targets, public.set_my_health_sharing,
--     public.delete_my_health_data, public.log_my_weight, public.delete_my_weight, public.add_my_water,
--     public.delete_my_water, public.log_my_food, public.update_my_food_entry, public.delete_my_food_entry,
--     public.log_my_activity, public.delete_my_activity, public.calc_nutrition_targets,
--     public._health_calc_for, public._apply_calculated_target, public._target_on, public._jnum,
--     public._jtext_list, public._clean_food_items, public._record_food_entry, public._food_entry_json,
--     public._food_day_totals, public._burned_kcal, public._weight_on, public.exercise_kcal,
--     public.exercise_kcal_per_rep, public.activity_kcal, public._health_member_day,
--     public._record_activity, public._health_share, public._meal_for_hour, public._user_couple;
--   drop table if exists public.food_items, public.food_entries, public.water_logs, public.weight_logs,
--     public.activity_logs, public.nutrition_targets, public.health_sharing, public.health_profiles;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.health_profiles (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  couple_id        uuid not null references public.couples (id) on delete cascade,
  birth_date       date,
  sex              text check (sex in ('female', 'male', 'unspecified')),
  height_cm        numeric(5, 1) check (height_cm between 100 and 250),
  activity_level   text check (activity_level in ('sedentary', 'light', 'moderate', 'active', 'very_active')),
  exercise_days    smallint check (exercise_days between 0 and 7),
  goal             text check (goal in ('lose', 'maintain', 'gain', 'fitness', 'health')),
  target_weight_kg numeric(5, 1) check (target_weight_kg between 30 and 300),
  pace             text not null default 'gentle' check (pace in ('gentle', 'steady')),
  diet             text[] not null default '{}',
  allergies        text[] not null default '{}',
  activities       text[] not null default '{}',
  water_goal_ml    integer check (water_goal_ml between 500 and 6000),
  count_exercise   boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.health_sharing (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  share_summary boolean not null default false,  -- daily calories/macros totals, calories burned
  share_food    boolean not null default false,  -- the meals and items themselves
  share_weight  boolean not null default false,  -- weight entries and trend
  share_goals   boolean not null default false,  -- goal and targets
  updated_at    timestamptz not null default now()
);

-- Dated history: the target for a day is the latest row on or before it.
create table public.nutrition_targets (
  user_id        uuid not null references auth.users (id) on delete cascade,
  effective_from date not null,
  calories       integer not null check (calories between 1000 and 6000),
  protein_g      integer check (protein_g between 0 and 400),
  carbs_g        integer check (carbs_g between 0 and 900),
  fat_g          integer check (fat_g between 0 and 300),
  fibre_g        integer check (fibre_g between 0 and 100),
  sugar_max_g    integer check (sugar_max_g between 0 and 300),
  sodium_max_mg  integer check (sodium_max_mg between 0 and 10000),
  sat_fat_max_g  integer check (sat_fat_max_g between 0 and 200),
  water_ml       integer check (water_ml between 500 and 6000),
  source         text not null check (source in ('calculated', 'manual')),
  bmr            integer,
  tdee           integer,
  details        jsonb not null default '{}'::jsonb,
  set_at         timestamptz not null default now(),
  primary key (user_id, effective_from)
);

create table public.weight_logs (
  user_id     uuid not null references auth.users (id) on delete cascade,
  couple_id   uuid not null references public.couples (id) on delete cascade,
  log_date    date not null,
  weight_kg   numeric(5, 1) not null check (weight_kg between 25 and 400),
  recorded_at timestamptz not null default now(),
  primary key (user_id, log_date)
);

create table public.water_logs (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  couple_id       uuid not null references public.couples (id) on delete cascade,
  log_date        date not null,
  ml              integer not null check (ml between 1 and 5000),
  idempotency_key text not null unique,
  recorded_at     timestamptz not null default now()
);
create index water_logs_user_day_idx on public.water_logs (user_id, log_date);

-- Timed or counted activity that is not on the exercise list: a plank in
-- seconds, a walk in minutes, steps. (Reps of listed exercises stay in
-- exercise_logs so the exercise challenge sees them.)
create table public.activity_logs (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  couple_id       uuid not null references public.couples (id) on delete cascade,
  log_date        date not null,
  activity        text not null check (activity ~ '^[a-z0-9]{1,40}$'),
  unit            text not null check (unit in ('seconds', 'minutes', 'steps', 'reps')),
  amount          integer not null check (amount between 1 and 100000),
  source          text not null default 'web' check (source in ('web', 'challenge', 'telegram')),
  idempotency_key text not null unique,
  recorded_at     timestamptz not null default now(),
  voided_at       timestamptz
);
create index activity_logs_user_day_idx on public.activity_logs (user_id, log_date) where voided_at is null;

create table public.food_entries (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  couple_id       uuid not null references public.couples (id) on delete cascade,
  log_date        date not null,
  eaten_at        timestamptz not null,
  meal            text not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  note            text check (char_length(note) <= 200),
  source          text not null check (source in ('web', 'telegram')),
  ai_estimated    boolean not null default false,
  confidence      text check (confidence in ('high', 'medium', 'low')),
  idempotency_key text not null unique,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz
);
create index food_entries_user_day_idx on public.food_entries (user_id, log_date) where deleted_at is null;

create table public.food_items (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references public.food_entries (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  position    smallint not null,
  name        text not null check (char_length(name) between 1 and 80),
  portion     text check (char_length(portion) <= 60),
  grams       numeric(7, 1) check (grams between 0 and 5000),
  calories    numeric(7, 1) not null check (calories between 0 and 5000),
  protein_g   numeric(6, 1) check (protein_g between 0 and 500),
  carbs_g     numeric(6, 1) check (carbs_g between 0 and 1000),
  fat_g       numeric(6, 1) check (fat_g between 0 and 500),
  sugar_g     numeric(6, 1) check (sugar_g between 0 and 1000),
  fibre_g     numeric(6, 1) check (fibre_g between 0 and 200),
  sodium_mg   numeric(8, 1) check (sodium_mg between 0 and 50000),
  sat_fat_g   numeric(6, 1) check (sat_fat_g between 0 and 300),
  confidence  text check (confidence in ('high', 'medium', 'low'))
);
create index food_items_entry_idx on public.food_items (entry_id);

-- ---------------------------------------------------------------------------
-- RLS: owners read their own rows. No direct writes; partners go via RPCs.
-- ---------------------------------------------------------------------------

alter table public.health_profiles   enable row level security;
alter table public.health_sharing    enable row level security;
alter table public.nutrition_targets enable row level security;
alter table public.weight_logs       enable row level security;
alter table public.water_logs        enable row level security;
alter table public.activity_logs     enable row level security;
alter table public.food_entries      enable row level security;
alter table public.food_items        enable row level security;

revoke all on public.health_profiles, public.health_sharing, public.nutrition_targets, public.weight_logs,
  public.water_logs, public.activity_logs, public.food_entries, public.food_items
from anon, authenticated;
grant select on public.health_profiles, public.health_sharing, public.nutrition_targets, public.weight_logs,
  public.water_logs, public.activity_logs, public.food_entries, public.food_items
to authenticated;

create policy "health_profiles: own" on public.health_profiles for select to authenticated using (user_id = auth.uid());
create policy "health_sharing: own" on public.health_sharing for select to authenticated using (user_id = auth.uid());
create policy "nutrition_targets: own" on public.nutrition_targets for select to authenticated using (user_id = auth.uid());
create policy "weight_logs: own" on public.weight_logs for select to authenticated using (user_id = auth.uid());
create policy "water_logs: own" on public.water_logs for select to authenticated using (user_id = auth.uid());
create policy "activity_logs: own" on public.activity_logs for select to authenticated using (user_id = auth.uid());
create policy "food_entries: own" on public.food_entries for select to authenticated using (user_id = auth.uid());
create policy "food_items: own" on public.food_items for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------

create or replace function public._user_couple(p_user_id uuid)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select couple_id from public.couple_members where user_id = p_user_id;
$$;

-- A number from a JSON object, range-checked. Missing/blank/null -> NULL.
create or replace function public._jnum(p jsonb, k text, lo numeric, hi numeric, label text)
returns numeric
language plpgsql immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p is null or jsonb_typeof(p) <> 'object' or not (p ? k) or jsonb_typeof(p -> k) = 'null'
     or (jsonb_typeof(p -> k) = 'string' and btrim(p ->> k) = '') then
    return null;
  end if;
  begin
    v := (p ->> k)::numeric;
  exception when others then
    raise exception '% must be a number.', label using errcode = '22023';
  end;
  if v < lo or v > hi then
    raise exception '% must be between % and %.', label, lo, hi using errcode = '22023';
  end if;
  return v;
end;
$$;

-- A short list of labels (diet, allergies, activities): trimmed, de-duplicated.
create or replace function public._jtext_list(p jsonb, k text, p_max integer default 12)
returns text[]
language sql immutable
set search_path = ''
as $$
  select coalesce(array_agg(v order by first_pos), '{}')
    from (
      select lower(left(btrim(e), 40)) as v, min(pos) as first_pos
        from jsonb_array_elements_text(case when jsonb_typeof(p -> k) = 'array' then p -> k else '[]'::jsonb end)
             with ordinality as t(e, pos)
       where btrim(e) <> ''
       group by 1
       order by 2
       limit p_max
    ) s;
$$;

create or replace function public._meal_for_hour(p_hour integer)
returns text
language sql immutable
set search_path = ''
as $$
  select case when p_hour < 4 then 'snack' when p_hour < 11 then 'breakfast' when p_hour < 15 then 'lunch'
              when p_hour < 17 then 'snack' when p_hour < 22 then 'dinner' else 'snack' end;
$$;

create or replace function public._weight_on(p_user_id uuid, p_day date)
returns numeric
language sql stable security definer
set search_path = ''
as $$
  select weight_kg from public.weight_logs
   where user_id = p_user_id and log_date <= p_day
   order by log_date desc limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Calories burned (estimates). Per-rep values are for a 70 kg adult, scaled
-- by body weight; timed activities use MET values:
--   kcal = MET × kg × hours.  Steps: 0.04 kcal per step at 70 kg.
-- ---------------------------------------------------------------------------

create or replace function public.exercise_kcal_per_rep(p_slug text)
returns numeric
language sql immutable
set search_path = ''
as $$
  select case p_slug
    when 'pushup' then 0.4 when 'kneepushup' then 0.25 when 'situp' then 0.25 when 'crunch' then 0.15
    when 'jumpingjack' then 0.15 when 'starjump' then 0.15 when 'squat' then 0.35 when 'jumpsquat' then 0.6
    when 'lunge' then 0.35 when 'burpee' then 1.0 when 'pullup' then 0.9 when 'chinup' then 0.9
    when 'dip' then 0.5 when 'mountainclimber' then 0.2 when 'legraise' then 0.2 when 'highknee' then 0.12
    when 'calfraise' then 0.1 when 'glutebridge' then 0.2 when 'stepup' then 0.3 when 'skip' then 0.12
    when 'skippingrope' then 0.12 when 'jumpingrope' then 0.12
    else 0.3 end;
$$;

create or replace function public.exercise_kcal(p_slug text, p_reps numeric, p_weight_kg numeric)
returns numeric
language sql immutable
set search_path = ''
as $$
  select coalesce(p_reps, 0) * public.exercise_kcal_per_rep(p_slug) * coalesce(p_weight_kg, 70) / 70.0;
$$;

create or replace function public.activity_kcal(p_activity text, p_unit text, p_amount numeric, p_weight_kg numeric)
returns numeric
language sql immutable
set search_path = ''
as $$
  select case
    when p_unit = 'steps' then p_amount * 0.04 * coalesce(p_weight_kg, 70) / 70.0
    when p_unit = 'reps' then public.exercise_kcal(p_activity, p_amount, p_weight_kg)
    else (case p_activity
            when 'plank' then 3.8 when 'walk' then 3.5 when 'brisk' then 4.3 when 'run' then 9.8
            when 'jog' then 7.0 when 'cycle' then 7.5 when 'swim' then 7.0 when 'yoga' then 2.5
            when 'stretch' then 2.3 when 'dance' then 5.0 when 'hiit' then 8.0 when 'hike' then 6.0
            when 'wallsit' then 3.0 when 'skip' then 11.0 when 'badminton' then 5.5 when 'gym' then 5.0
            else 4.0 end)
         * coalesce(p_weight_kg, 70)
         * (case when p_unit = 'seconds' then p_amount / 3600.0 else p_amount / 60.0 end)
  end;
$$;

create or replace function public._burned_kcal(p_user_id uuid, p_day date)
returns numeric
language sql stable security definer
set search_path = ''
as $$
  with w as (select public._weight_on(p_user_id, p_day) as kg)
  select round(
      coalesce((select sum(public.exercise_kcal(e.slug, l.reps, w.kg))
                  from public.exercise_logs l join public.exercises e on e.id = l.exercise_id
                 where l.user_id = p_user_id and l.workout_date = p_day and l.voided_at is null), 0)
    + coalesce((select sum(public.activity_kcal(a.activity, a.unit, a.amount, w.kg))
                  from public.activity_logs a
                 where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null), 0))
    from w;
$$;

-- ---------------------------------------------------------------------------
-- Targets: Mifflin-St Jeor BMR × activity factor = TDEE, then a gentle goal
-- adjustment. Estimates only; the page and the bot say so.
-- ---------------------------------------------------------------------------

create or replace function public.calc_nutrition_targets(
  p_sex text, p_age integer, p_height_cm numeric, p_weight_kg numeric, p_activity text,
  p_goal text, p_pace text default 'gentle', p_count_exercise boolean default false,
  p_target_weight_kg numeric default null
)
returns jsonb
language plpgsql immutable
set search_path = ''
as $$
declare
  v_missing text[] := '{}';
  v_bmr numeric; v_factor numeric; v_tdee numeric; v_adjust numeric := 0; v_floor numeric;
  v_kcal numeric; v_bmi numeric; v_ref_kg numeric; v_protein_per_kg numeric;
  v_protein integer; v_fat integer; v_carbs integer; v_notes text[] := '{}';
begin
  if p_age is null then v_missing := array_append(v_missing, 'date of birth'); end if;
  if p_height_cm is null then v_missing := array_append(v_missing, 'height'); end if;
  if p_weight_kg is null then v_missing := array_append(v_missing, 'weight'); end if;
  if p_activity is null then v_missing := array_append(v_missing, 'activity level'); end if;
  if cardinality(v_missing) > 0 then
    return jsonb_build_object('status', 'incomplete', 'missing', to_jsonb(v_missing));
  end if;
  if p_age < 18 then
    return jsonb_build_object('status', 'under_18',
      'message', 'Calorie targets here are for adults. Please ask a doctor or school nurse about what is right for you.');
  end if;

  v_bmr := 10 * p_weight_kg + 6.25 * p_height_cm - 5 * p_age
           + case p_sex when 'male' then 5 when 'female' then -161 else -78 end;
  v_factor := case p_activity when 'sedentary' then 1.2 when 'light' then 1.375 when 'moderate' then 1.55
                              when 'active' then 1.725 else 1.9 end;
  if p_count_exercise then
    -- Logged exercise is added to the day's budget instead, so the base
    -- must not already include it (no double counting).
    v_factor := 1.2;
    v_notes := array_append(v_notes, 'Base uses the "mostly sitting" factor because your logged exercise is added on top each day.');
  end if;
  v_tdee := v_bmr * v_factor;

  if p_goal = 'lose' then
    if p_target_weight_kg is not null and p_target_weight_kg >= p_weight_kg then
      v_notes := array_append(v_notes, 'Your target weight is not below your current weight, so no deficit is applied.');
    else
      v_adjust := -least(case when p_pace = 'steady' then 500 else 250 end, 0.20 * v_tdee);
    end if;
  elsif p_goal = 'gain' then
    if p_target_weight_kg is not null and p_target_weight_kg <= p_weight_kg then
      v_notes := array_append(v_notes, 'Your target weight is not above your current weight, so no surplus is applied.');
    else
      v_adjust := case when p_pace = 'steady' then 350 else 200 end;
    end if;
  end if;

  v_floor := greatest(v_bmr, case p_sex when 'male' then 1500 when 'female' then 1200 else 1350 end);
  v_kcal := v_tdee + v_adjust;
  if v_adjust < 0 and v_kcal < v_floor then
    v_kcal := least(v_floor, v_tdee);
    v_notes := array_append(v_notes, 'The deficit was reduced so your target stays at a safe minimum.');
  end if;
  v_kcal := greatest(1000, least(6000, round(v_kcal / 10) * 10));

  v_bmi := p_weight_kg / power(p_height_cm / 100.0, 2);
  -- For a BMI above 30, protein is based on the weight at BMI 27 (a common
  -- adjustment), so the target is not inflated.
  v_ref_kg := case when v_bmi > 30 then 27 * power(p_height_cm / 100.0, 2) else p_weight_kg end;
  v_protein_per_kg := case when p_goal in ('lose', 'gain', 'fitness') then 1.6 else 1.2 end;
  v_protein := least(round(v_ref_kg * v_protein_per_kg), round(v_kcal * 0.35 / 4))::integer;
  v_fat := round(v_kcal * 0.30 / 9)::integer;
  v_carbs := greatest(0, round((v_kcal - v_protein * 4 - v_fat * 9) / 4))::integer;

  return jsonb_build_object(
    'status', 'ok',
    'calories', v_kcal::integer,
    'protein_g', v_protein,
    'carbs_g', v_carbs,
    'fat_g', v_fat,
    'fibre_g', least(100, round(14 * v_kcal / 1000))::integer,
    'sugar_max_g', round(v_kcal * 0.10 / 4)::integer,
    'sat_fat_max_g', round(v_kcal * 0.10 / 9)::integer,
    'sodium_max_mg', 2000,
    'water_ml', greatest(1500, least(4000, round(p_weight_kg * 35 / 50) * 50))::integer,
    'bmr', round(v_bmr)::integer,
    'tdee', round(v_tdee)::integer,
    'details', jsonb_build_object(
      'method', 'Mifflin-St Jeor',
      'activity_factor', v_factor,
      'goal_adjustment', round(v_adjust)::integer,
      'bmi', round(v_bmi, 1),
      'protein_per_kg', v_protein_per_kg,
      'protein_reference_kg', round(v_ref_kg, 1),
      'notes', to_jsonb(v_notes)));
end;
$$;

create or replace function public._health_calc_for(p_user_id uuid, p_today date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select public.calc_nutrition_targets(
           p.sex, extract(year from age(p_today, p.birth_date))::integer, p.height_cm,
           public._weight_on(p_user_id, p_today), p.activity_level, p.goal, p.pace, p.count_exercise,
           p.target_weight_kg)
    from public.health_profiles p
   where p.user_id = p_user_id;
$$;

create or replace function public._target_on(p_user_id uuid, p_day date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select to_jsonb(t) - 'user_id' from public.nutrition_targets t
   where t.user_id = p_user_id and t.effective_from <= p_day
   order by t.effective_from desc limit 1;
$$;

-- Saves a calculated target from today, unless the person chose their own
-- (manual) targets. History before today is kept as it was.
create or replace function public._apply_calculated_target(p_user_id uuid, p_today date, p_force boolean default false)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_calc jsonb := public._health_calc_for(p_user_id, p_today);
  v_current jsonb := public._target_on(p_user_id, p_today);
begin
  if v_calc is null or v_calc ->> 'status' <> 'ok' then return; end if;
  if not p_force and v_current ->> 'source' = 'manual' then return; end if;
  insert into public.nutrition_targets (user_id, effective_from, calories, protein_g, carbs_g, fat_g, fibre_g,
    sugar_max_g, sodium_max_mg, sat_fat_max_g, water_ml, source, bmr, tdee, details)
  values (p_user_id, p_today, (v_calc ->> 'calories')::int, (v_calc ->> 'protein_g')::int, (v_calc ->> 'carbs_g')::int,
    (v_calc ->> 'fat_g')::int, (v_calc ->> 'fibre_g')::int, (v_calc ->> 'sugar_max_g')::int,
    (v_calc ->> 'sodium_max_mg')::int, (v_calc ->> 'sat_fat_max_g')::int, (v_calc ->> 'water_ml')::int,
    'calculated', (v_calc ->> 'bmr')::int, (v_calc ->> 'tdee')::int, v_calc -> 'details')
  on conflict (user_id, effective_from) do update
    set calories = excluded.calories, protein_g = excluded.protein_g, carbs_g = excluded.carbs_g,
        fat_g = excluded.fat_g, fibre_g = excluded.fibre_g, sugar_max_g = excluded.sugar_max_g,
        sodium_max_mg = excluded.sodium_max_mg, sat_fat_max_g = excluded.sat_fat_max_g,
        water_ml = excluded.water_ml, source = 'calculated', bmr = excluded.bmr, tdee = excluded.tdee,
        details = excluded.details, set_at = now();
end;
$$;

-- What the partner may see of this person.
create or replace function public._health_share(p_user_id uuid)
returns public.health_sharing
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select s from public.health_sharing s where s.user_id = p_user_id),
    row(p_user_id, false, false, false, false, now())::public.health_sharing);
$$;

-- ---------------------------------------------------------------------------
-- Profile, targets, sharing, deletion (website)
-- ---------------------------------------------------------------------------

create or replace function public.get_my_health()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_profile public.health_profiles;
begin
  select * into v_profile from public.health_profiles where user_id = auth.uid();
  return jsonb_build_object(
    'today', v_today,
    'timezone', (select timezone from public.couples where id = v_couple),
    'profile', case when v_profile.user_id is null then null else to_jsonb(v_profile) - 'user_id' - 'couple_id' end,
    'age', case when v_profile.birth_date is null then null
                else extract(year from age(v_today, v_profile.birth_date))::int end,
    'sharing', to_jsonb(public._health_share(auth.uid())) - 'user_id',
    'target', public._target_on(auth.uid(), v_today),
    'calculated', public._health_calc_for(auth.uid(), v_today),
    'weight', (select jsonb_build_object('kg', weight_kg, 'date', log_date) from public.weight_logs
                where user_id = auth.uid() order by log_date desc limit 1),
    'weights', coalesce((select jsonb_agg(jsonb_build_object('date', log_date, 'kg', weight_kg) order by log_date desc)
                           from (select * from public.weight_logs where user_id = auth.uid()
                                  order by log_date desc limit 60) w), '[]'::jsonb),
    'target_history', coalesce((select jsonb_agg(jsonb_build_object('from', effective_from, 'calories', calories,
                                  'protein_g', protein_g, 'source', source) order by effective_from desc)
                                  from (select * from public.nutrition_targets where user_id = auth.uid()
                                         order by effective_from desc limit 20) t), '[]'::jsonb));
end;
$$;

create or replace function public.save_my_health_profile(p jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_birth date;
  v_weight numeric := public._jnum(p, 'weight_kg', 25, 400, 'Weight');
  v_text text;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  v_text := nullif(btrim(p ->> 'birth_date'), '');
  if v_text is not null then
    begin
      v_birth := v_text::date;
    exception when others then
      raise exception 'Please enter your date of birth as a date.' using errcode = '22023';
    end;
    if v_birth > v_today or v_birth < date '1900-01-01' then
      raise exception 'Please check your date of birth.' using errcode = '22023';
    end if;
  end if;
  if p ->> 'sex' is not null and p ->> 'sex' not in ('female', 'male', 'unspecified') then
    raise exception 'Unknown option for sex.' using errcode = '22023';
  end if;
  if p ->> 'activity_level' is not null
     and p ->> 'activity_level' not in ('sedentary', 'light', 'moderate', 'active', 'very_active') then
    raise exception 'Unknown activity level.' using errcode = '22023';
  end if;
  if p ->> 'goal' is not null and p ->> 'goal' not in ('lose', 'maintain', 'gain', 'fitness', 'health') then
    raise exception 'Unknown goal.' using errcode = '22023';
  end if;
  if coalesce(p ->> 'pace', 'gentle') not in ('gentle', 'steady') then
    raise exception 'Unknown pace.' using errcode = '22023';
  end if;

  insert into public.health_profiles as hp (user_id, couple_id, birth_date, sex, height_cm, activity_level,
    exercise_days, goal, target_weight_kg, pace, diet, allergies, activities, water_goal_ml, count_exercise, updated_at)
  values (auth.uid(), v_couple, v_birth, p ->> 'sex', public._jnum(p, 'height_cm', 100, 250, 'Height'),
    p ->> 'activity_level', public._jnum(p, 'exercise_days', 0, 7, 'Exercise days')::smallint, p ->> 'goal',
    public._jnum(p, 'target_weight_kg', 30, 300, 'Target weight'), coalesce(p ->> 'pace', 'gentle'),
    public._jtext_list(p, 'diet'), public._jtext_list(p, 'allergies'), public._jtext_list(p, 'activities'),
    public._jnum(p, 'water_goal_ml', 500, 6000, 'Water goal')::integer,
    coalesce((p ->> 'count_exercise')::boolean, false), now())
  on conflict (user_id) do update
    set couple_id = excluded.couple_id, birth_date = excluded.birth_date, sex = excluded.sex,
        height_cm = excluded.height_cm, activity_level = excluded.activity_level,
        exercise_days = excluded.exercise_days, goal = excluded.goal,
        target_weight_kg = excluded.target_weight_kg, pace = excluded.pace, diet = excluded.diet,
        allergies = excluded.allergies, activities = excluded.activities,
        water_goal_ml = excluded.water_goal_ml, count_exercise = excluded.count_exercise, updated_at = now();

  if v_weight is not null then
    insert into public.weight_logs (user_id, couple_id, log_date, weight_kg)
    values (auth.uid(), v_couple, v_today, round(v_weight, 1))
    on conflict (user_id, log_date) do update set weight_kg = excluded.weight_kg, recorded_at = now();
  end if;

  perform public._apply_calculated_target(auth.uid(), v_today);
  return public.get_my_health();
end;
$$;

create or replace function public.set_my_targets(p jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_kcal numeric;
begin
  v_kcal := public._jnum(p, 'calories', 0, 6000, 'Daily calories');
  if v_kcal is null then
    raise exception 'Please enter a daily calorie target.' using errcode = '22023';
  end if;
  if v_kcal < 1200 then
    raise exception 'For safety the app does not set a daily target under 1,200 kcal. A doctor or dietitian can help with lower targets.'
      using errcode = '22023';
  end if;
  insert into public.nutrition_targets (user_id, effective_from, calories, protein_g, carbs_g, fat_g, fibre_g,
    sugar_max_g, sodium_max_mg, sat_fat_max_g, water_ml, source, details)
  values (auth.uid(), v_today, round(v_kcal)::int,
    public._jnum(p, 'protein_g', 0, 400, 'Protein')::int, public._jnum(p, 'carbs_g', 0, 900, 'Carbs')::int,
    public._jnum(p, 'fat_g', 0, 300, 'Fat')::int, public._jnum(p, 'fibre_g', 0, 100, 'Fibre')::int,
    public._jnum(p, 'sugar_max_g', 0, 300, 'Sugar limit')::int,
    public._jnum(p, 'sodium_max_mg', 0, 10000, 'Sodium limit')::int,
    public._jnum(p, 'sat_fat_max_g', 0, 200, 'Saturated fat limit')::int,
    public._jnum(p, 'water_ml', 500, 6000, 'Water')::int, 'manual', '{}'::jsonb)
  on conflict (user_id, effective_from) do update
    set calories = excluded.calories, protein_g = excluded.protein_g, carbs_g = excluded.carbs_g,
        fat_g = excluded.fat_g, fibre_g = excluded.fibre_g, sugar_max_g = excluded.sugar_max_g,
        sodium_max_mg = excluded.sodium_max_mg, sat_fat_max_g = excluded.sat_fat_max_g,
        water_ml = excluded.water_ml, source = 'manual', bmr = null, tdee = null,
        details = '{}'::jsonb, set_at = now();
  return public.get_my_health();
end;
$$;

create or replace function public.use_calculated_targets()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_calc jsonb;
begin
  v_calc := public._health_calc_for(auth.uid(), public.couple_today(v_couple));
  if v_calc is null or v_calc ->> 'status' <> 'ok' then
    raise exception 'Fill in your profile (date of birth, height, weight and activity) first.' using errcode = '22023';
  end if;
  perform public._apply_calculated_target(auth.uid(), public.couple_today(v_couple), true);
  return public.get_my_health();
end;
$$;

create or replace function public.set_my_health_sharing(p_summary boolean, p_food boolean, p_weight boolean, p_goals boolean)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  insert into public.health_sharing (user_id, share_summary, share_food, share_weight, share_goals)
  values (auth.uid(), coalesce(p_summary, false), coalesce(p_food, false), coalesce(p_weight, false), coalesce(p_goals, false))
  on conflict (user_id) do update
    set share_summary = excluded.share_summary, share_food = excluded.share_food,
        share_weight = excluded.share_weight, share_goals = excluded.share_goals, updated_at = now();
  return to_jsonb(public._health_share(auth.uid())) - 'user_id';
end;
$$;

-- Deletes the person's health data (profile, targets, food, weight, water,
-- activity). Exercise logs belong to the exercise challenge and are kept.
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
  delete from public.food_entries where user_id = auth.uid();
  delete from public.water_logs where user_id = auth.uid();
  delete from public.weight_logs where user_id = auth.uid();
  delete from public.activity_logs where user_id = auth.uid();
  delete from public.nutrition_targets where user_id = auth.uid();
  delete from public.health_sharing where user_id = auth.uid();
  delete from public.health_profiles where user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- Weight, water, activity
-- ---------------------------------------------------------------------------

create or replace function public.log_my_weight(p_kg numeric, p_date date default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_day date := coalesce(p_date, v_today);
begin
  if p_kg is null or p_kg < 25 or p_kg > 400 then
    raise exception 'Weight must be between 25 and 400 kg.' using errcode = '22023';
  end if;
  if v_day > v_today or v_day < v_today - 366 then
    raise exception 'Choose a date in the past year.' using errcode = '22023';
  end if;
  insert into public.weight_logs (user_id, couple_id, log_date, weight_kg)
  values (auth.uid(), v_couple, v_day, round(p_kg, 1))
  on conflict (user_id, log_date) do update set weight_kg = excluded.weight_kg, recorded_at = now();
  -- A new weight changes the calculated estimate (from today onwards only).
  if v_day = v_today then perform public._apply_calculated_target(auth.uid(), v_today); end if;
  return jsonb_build_object('date', v_day, 'kg', round(p_kg, 1));
end;
$$;

create or replace function public.delete_my_weight(p_date date)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  delete from public.weight_logs where user_id = auth.uid() and log_date = p_date;
end;
$$;

create or replace function public.add_my_water(p_ml integer, p_client_key text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_key text := 'web:' || auth.uid() || ':' || coalesce(nullif(btrim(p_client_key), ''), gen_random_uuid()::text);
begin
  if p_ml is null or p_ml < 1 or p_ml > 5000 then
    raise exception 'Water must be between 1 and 5000 ml.' using errcode = '22023';
  end if;
  insert into public.water_logs (user_id, couple_id, log_date, ml, idempotency_key)
  values (auth.uid(), v_couple, v_today, p_ml, v_key)
  on conflict (idempotency_key) do nothing;
  return jsonb_build_object('date', v_today,
    'total_ml', (select coalesce(sum(ml), 0) from public.water_logs where user_id = auth.uid() and log_date = v_today));
end;
$$;

create or replace function public.delete_my_water(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  delete from public.water_logs where id = p_id and user_id = auth.uid();
end;
$$;

create or replace function public._record_activity(
  p_user_id uuid, p_activity text, p_unit text, p_amount integer, p_source text, p_key text, p_day date default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._user_couple(p_user_id);
  v_slug text := public.exercise_slug(p_activity);
  v_row public.activity_logs;
begin
  if v_couple is null then raise exception 'Join a couple space first.' using errcode = '42501'; end if;
  if v_slug is null or v_slug = '' then
    raise exception 'Name the activity (letters or numbers).' using errcode = '22023';
  end if;
  if p_unit not in ('seconds', 'minutes', 'steps', 'reps') then
    raise exception 'Unknown unit.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > (case p_unit when 'steps' then 100000 when 'seconds' then 36000
                                                                when 'minutes' then 1440 else 10000 end) then
    raise exception 'That amount is out of range.' using errcode = '22023';
  end if;
  insert into public.activity_logs (user_id, couple_id, log_date, activity, unit, amount, source, idempotency_key)
  values (p_user_id, v_couple, coalesce(p_day, public.couple_today(v_couple)), left(v_slug, 40), p_unit, p_amount,
          p_source, p_key)
  on conflict (idempotency_key) do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.activity_logs where idempotency_key = p_key and user_id = p_user_id;
    return jsonb_build_object('id', v_row.id, 'duplicate', true, 'log_date', v_row.log_date);
  end if;
  return jsonb_build_object('id', v_row.id, 'duplicate', false, 'log_date', v_row.log_date,
    'kcal', round(public.activity_kcal(v_row.activity, v_row.unit, v_row.amount,
                                       public._weight_on(p_user_id, v_row.log_date))));
end;
$$;

create or replace function public.log_my_activity(p_activity text, p_unit text, p_amount integer, p_client_key text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  return public._record_activity(auth.uid(), p_activity, p_unit, p_amount, 'web',
    'web:' || auth.uid() || ':' || coalesce(nullif(btrim(p_client_key), ''), gen_random_uuid()::text));
end;
$$;

create or replace function public.delete_my_activity(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  update public.activity_logs set voided_at = now()
   where id = p_id and user_id = auth.uid() and voided_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Food
-- ---------------------------------------------------------------------------

create or replace function public._clean_food_items(p_items jsonb)
returns jsonb
language plpgsql immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_out jsonb := '[]'::jsonb;
  v_name text;
  v_kcal numeric;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one food item.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 30 then
    raise exception 'That is a lot of items: please split it into a few meals (30 items at most).' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_name := btrim(coalesce(v_item ->> 'name', ''));
    if v_name = '' then
      raise exception 'Each item needs a name.' using errcode = '22023';
    end if;
    v_kcal := public._jnum(v_item, 'calories', 0, 5000, 'Calories');
    if v_kcal is null then
      raise exception 'Each item needs calories (your best guess is fine): %', left(v_name, 40) using errcode = '22023';
    end if;
    v_out := v_out || jsonb_build_object(
      'name', left(v_name, 80),
      'portion', nullif(left(btrim(coalesce(v_item ->> 'portion', '')), 60), ''),
      'grams', round(public._jnum(v_item, 'grams', 0, 5000, 'Grams'), 1),
      'calories', round(v_kcal, 1),
      'protein_g', round(public._jnum(v_item, 'protein_g', 0, 500, 'Protein'), 1),
      'carbs_g', round(public._jnum(v_item, 'carbs_g', 0, 1000, 'Carbs'), 1),
      'fat_g', round(public._jnum(v_item, 'fat_g', 0, 500, 'Fat'), 1),
      'sugar_g', round(public._jnum(v_item, 'sugar_g', 0, 1000, 'Sugar'), 1),
      'fibre_g', round(public._jnum(v_item, 'fibre_g', 0, 200, 'Fibre'), 1),
      'sodium_mg', round(public._jnum(v_item, 'sodium_mg', 0, 50000, 'Sodium'), 1),
      'sat_fat_g', round(public._jnum(v_item, 'sat_fat_g', 0, 300, 'Saturated fat'), 1),
      'confidence', case when v_item ->> 'confidence' in ('high', 'medium', 'low') then v_item ->> 'confidence' end);
  end loop;
  return v_out;
end;
$$;

create or replace function public._food_entry_json(p_entry_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id, 'log_date', e.log_date, 'eaten_at', e.eaten_at, 'meal', e.meal, 'note', e.note,
    'source', e.source, 'ai_estimated', e.ai_estimated, 'confidence', e.confidence,
    'items', coalesce((select jsonb_agg(to_jsonb(i) - 'entry_id' - 'user_id' order by i.position)
                         from public.food_items i where i.entry_id = e.id), '[]'::jsonb),
    'calories', (select round(sum(calories)) from public.food_items i where i.entry_id = e.id),
    'protein_g', (select round(sum(protein_g), 1) from public.food_items i where i.entry_id = e.id))
  from public.food_entries e where e.id = p_entry_id;
$$;

create or replace function public._record_food_entry(
  p_user_id uuid, p_meal text, p_items jsonb, p_note text, p_source text, p_key text,
  p_eaten_at timestamptz default now(), p_ai boolean default false, p_confidence text default null,
  p_log_date date default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._user_couple(p_user_id);
  v_tz text;
  v_items jsonb := public._clean_food_items(p_items);
  v_existing uuid;
  v_entry uuid;
  v_today date;
  v_day date;
  v_meal text := nullif(btrim(coalesce(p_meal, '')), '');
begin
  if v_couple is null then raise exception 'Join a couple space first.' using errcode = '42501'; end if;
  select timezone into v_tz from public.couples where id = v_couple;
  v_today := public.couple_today(v_couple);
  v_day := coalesce(p_log_date, (coalesce(p_eaten_at, now()) at time zone v_tz)::date);
  if v_day > v_today or v_day < v_today - 30 then
    raise exception 'Food can be logged for today or the past 30 days.' using errcode = '22023';
  end if;
  if v_meal is not null and v_meal not in ('breakfast', 'lunch', 'dinner', 'snack') then
    raise exception 'Unknown meal.' using errcode = '22023';
  end if;

  select id into v_existing from public.food_entries where idempotency_key = p_key;
  if v_existing is not null then
    if (select user_id from public.food_entries where id = v_existing) <> p_user_id then
      raise exception 'That entry belongs to someone else.' using errcode = '42501';
    end if;
    return public._food_entry_json(v_existing) || jsonb_build_object('duplicate', true);
  end if;

  insert into public.food_entries (user_id, couple_id, log_date, eaten_at, meal, note, source, ai_estimated,
                                   confidence, idempotency_key)
  values (p_user_id, v_couple, v_day,
          case when p_log_date is not null and p_log_date <> (coalesce(p_eaten_at, now()) at time zone v_tz)::date
               then (p_log_date + time '12:00') at time zone v_tz else coalesce(p_eaten_at, now()) end,
          coalesce(v_meal, public._meal_for_hour(extract(hour from coalesce(p_eaten_at, now()) at time zone v_tz)::int)),
          nullif(left(btrim(coalesce(p_note, '')), 200), ''), p_source, coalesce(p_ai, false),
          case when p_confidence in ('high', 'medium', 'low') then p_confidence end, p_key)
  returning id into v_entry;

  insert into public.food_items (entry_id, user_id, position, name, portion, grams, calories, protein_g, carbs_g,
                                 fat_g, sugar_g, fibre_g, sodium_mg, sat_fat_g, confidence)
  select v_entry, p_user_id, ord::smallint, i ->> 'name', i ->> 'portion', (i ->> 'grams')::numeric,
         (i ->> 'calories')::numeric, (i ->> 'protein_g')::numeric, (i ->> 'carbs_g')::numeric,
         (i ->> 'fat_g')::numeric, (i ->> 'sugar_g')::numeric, (i ->> 'fibre_g')::numeric,
         (i ->> 'sodium_mg')::numeric, (i ->> 'sat_fat_g')::numeric, i ->> 'confidence'
    from jsonb_array_elements(v_items) with ordinality as t(i, ord);

  return public._food_entry_json(v_entry) || jsonb_build_object('duplicate', false);
end;
$$;

create or replace function public.log_my_food(
  p_meal text, p_items jsonb, p_note text, p_client_key text, p_log_date date default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  if nullif(btrim(coalesce(p_client_key, '')), '') is null then
    raise exception 'Missing request id.' using errcode = '22023';
  end if;
  return public._record_food_entry(auth.uid(), p_meal, p_items, p_note, 'web',
    'web:' || auth.uid() || ':' || left(p_client_key, 80), now(), false, null, p_log_date);
end;
$$;

create or replace function public.update_my_food_entry(p_entry_id uuid, p_meal text, p_items jsonb, p_note text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_items jsonb := public._clean_food_items(p_items);
begin
  perform public._require_member();
  if not exists (select 1 from public.food_entries where id = p_entry_id and user_id = auth.uid() and deleted_at is null) then
    raise exception 'That meal is not yours or was removed.' using errcode = '42501';
  end if;
  if p_meal is not null and p_meal not in ('breakfast', 'lunch', 'dinner', 'snack') then
    raise exception 'Unknown meal.' using errcode = '22023';
  end if;
  update public.food_entries
     set meal = coalesce(p_meal, meal), note = nullif(left(btrim(coalesce(p_note, '')), 200), ''), updated_at = now()
   where id = p_entry_id;
  delete from public.food_items where entry_id = p_entry_id;
  insert into public.food_items (entry_id, user_id, position, name, portion, grams, calories, protein_g, carbs_g,
                                 fat_g, sugar_g, fibre_g, sodium_mg, sat_fat_g, confidence)
  select p_entry_id, auth.uid(), ord::smallint, i ->> 'name', i ->> 'portion', (i ->> 'grams')::numeric,
         (i ->> 'calories')::numeric, (i ->> 'protein_g')::numeric, (i ->> 'carbs_g')::numeric,
         (i ->> 'fat_g')::numeric, (i ->> 'sugar_g')::numeric, (i ->> 'fibre_g')::numeric,
         (i ->> 'sodium_mg')::numeric, (i ->> 'sat_fat_g')::numeric, i ->> 'confidence'
    from jsonb_array_elements(v_items) with ordinality as t(i, ord);
  return public._food_entry_json(p_entry_id);
end;
$$;

create or replace function public.delete_my_food_entry(p_entry_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  update public.food_entries set deleted_at = now(), updated_at = now()
   where id = p_entry_id and user_id = auth.uid() and deleted_at is null;
end;
$$;

-- Totals for a day, or NULL when nothing was logged (missing, not zero).
-- *_unknown counts items whose value was not known.
create or replace function public._food_day_totals(p_user_id uuid, p_day date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select case when count(distinct e.id) = 0 then null else jsonb_build_object(
      'entries', count(distinct e.id),
      'calories', round(sum(i.calories)),
      'protein_g', round(sum(i.protein_g), 1), 'carbs_g', round(sum(i.carbs_g), 1),
      'fat_g', round(sum(i.fat_g), 1), 'sugar_g', round(sum(i.sugar_g), 1),
      'fibre_g', round(sum(i.fibre_g), 1), 'sodium_mg', round(sum(i.sodium_mg)),
      'sat_fat_g', round(sum(i.sat_fat_g), 1),
      'protein_unknown', count(*) filter (where i.protein_g is null),
      'carbs_unknown', count(*) filter (where i.carbs_g is null),
      'fat_unknown', count(*) filter (where i.fat_g is null)) end
    from public.food_entries e
    join public.food_items i on i.entry_id = e.id
   where e.user_id = p_user_id and e.log_date = p_day and e.deleted_at is null;
$$;

-- One person's day, limited to what the viewer may see.
create or replace function public._health_member_day(p_user_id uuid, p_day date, p_is_me boolean)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_share public.health_sharing := public._health_share(p_user_id);
  v_summary boolean := p_is_me or v_share.share_summary;
  v_target jsonb := public._target_on(p_user_id, p_day);
  v_totals jsonb := public._food_day_totals(p_user_id, p_day);
  v_burned numeric := public._burned_kcal(p_user_id, p_day);
  v_count boolean := coalesce((select count_exercise from public.health_profiles where user_id = p_user_id), false);
  v_budget numeric;
begin
  v_budget := (v_target ->> 'calories')::numeric + case when v_count then v_burned else 0 end;
  return jsonb_build_object(
    'user_id', p_user_id,
    'is_me', p_is_me,
    'display_name', (select display_name from public.profiles where id = p_user_id),
    'avatar_emoji', (select avatar_emoji from public.profiles where id = p_user_id),
    'shared', jsonb_build_object('summary', v_share.share_summary, 'food', v_share.share_food,
                                 'weight', v_share.share_weight, 'goals', v_share.share_goals),
    'visible', v_summary,
    'has_profile', exists (select 1 from public.health_profiles where user_id = p_user_id),
    'consumed', case when v_summary then v_totals end,
    'target', case when p_is_me or v_share.share_goals or v_share.share_summary then v_target end,
    'burned_kcal', case when v_summary then v_burned end,
    'count_exercise', v_count,
    'budget_kcal', case when v_summary then v_budget end,
    'remaining_kcal', case when v_summary and v_budget is not null
                           then v_budget - coalesce((v_totals ->> 'calories')::numeric, 0) end,
    'water_ml', case when v_summary then (select sum(ml) from public.water_logs
                                           where user_id = p_user_id and log_date = p_day) end,
    'water', case when p_is_me then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'ml', ml) order by recorded_at)
                                                from public.water_logs where user_id = p_user_id and log_date = p_day), '[]'::jsonb) end,
    'weight_kg', case when p_is_me or v_share.share_weight
                      then (select weight_kg from public.weight_logs where user_id = p_user_id and log_date = p_day) end,
    'activities', case when v_summary then coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'activity', a.activity,
                         'unit', a.unit, 'amount', a.amount, 'source', a.source,
                         'kcal', round(public.activity_kcal(a.activity, a.unit, a.amount, public._weight_on(p_user_id, p_day))))
                         order by a.recorded_at)
                         from public.activity_logs a
                        where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null), '[]'::jsonb) end,
    'entries', case when p_is_me or v_share.share_food then
                 coalesce((select jsonb_agg(public._food_entry_json(e.id) order by e.eaten_at)
                             from public.food_entries e
                            where e.user_id = p_user_id and e.log_date = p_day and e.deleted_at is null), '[]'::jsonb) end);
end;
$$;

-- The Health page's Today view for both partners.
create or replace function public.get_health_day(p_date date default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
  v_day date := coalesce(p_date, v_today);
begin
  if v_day > v_today or v_day < v_today - 3660 then
    raise exception 'Choose a day up to today.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'today', v_today, 'date', v_day,
    'timezone', (select timezone from public.couples where id = v_couple),
    'members', (select jsonb_agg(public._health_member_day(m.user_id, v_day, m.user_id = auth.uid())
                                 order by (m.user_id = auth.uid()) desc, m.joined_at)
                  from public.couple_members m where m.couple_id = v_couple));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: website RPCs to signed-in users; internals stay private.
-- ---------------------------------------------------------------------------

revoke all on function public._user_couple(uuid), public._weight_on(uuid, date), public._burned_kcal(uuid, date),
  public._health_calc_for(uuid, date), public._target_on(uuid, date),
  public._apply_calculated_target(uuid, date, boolean), public._health_share(uuid),
  public._record_activity(uuid, text, text, integer, text, text, date),
  public._food_entry_json(uuid),
  public._record_food_entry(uuid, text, jsonb, text, text, text, timestamptz, boolean, text, date),
  public._food_day_totals(uuid, date), public._health_member_day(uuid, date, boolean)
from public, anon, authenticated;

revoke all on function public.get_my_health(), public.save_my_health_profile(jsonb), public.set_my_targets(jsonb),
  public.use_calculated_targets(), public.set_my_health_sharing(boolean, boolean, boolean, boolean),
  public.delete_my_health_data(text), public.log_my_weight(numeric, date), public.delete_my_weight(date),
  public.add_my_water(integer, text), public.delete_my_water(uuid),
  public.log_my_activity(text, text, integer, text), public.delete_my_activity(uuid),
  public.log_my_food(text, jsonb, text, text, date), public.update_my_food_entry(uuid, text, jsonb, text),
  public.delete_my_food_entry(uuid), public.get_health_day(date)
from public, anon;
grant execute on function public.get_my_health(), public.save_my_health_profile(jsonb), public.set_my_targets(jsonb),
  public.use_calculated_targets(), public.set_my_health_sharing(boolean, boolean, boolean, boolean),
  public.delete_my_health_data(text), public.log_my_weight(numeric, date), public.delete_my_weight(date),
  public.add_my_water(integer, text), public.delete_my_water(uuid),
  public.log_my_activity(text, text, integer, text), public.delete_my_activity(uuid),
  public.log_my_food(text, jsonb, text, text, date), public.update_my_food_entry(uuid, text, jsonb, text),
  public.delete_my_food_entry(uuid), public.get_health_day(date)
to authenticated;
