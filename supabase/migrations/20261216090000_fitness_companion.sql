-- Baobao Fit: a fitness companion with EXP, levels 1–300, forms, daily and
-- custom challenges, rest days, rewards and ascension.
--
-- Principles
--   * EXP is computed by the server from the real logs (exercise reps,
--     timed activity, steps, meals logged, water goal, challenges). The
--     browser never sends EXP. Every award is a ledger row with a unique
--     source_key per person, so nothing can be awarded twice.
--   * Forms come from level AND consistency (active days in the last 30),
--     never from body weight. Outfits such as "cosy" or "slim" are styles you
--     pick; nothing is assigned from your body.
--   * Rest is never punished: planned rest days (weekly or one-off) don't
--     count as inactive. After 3 unplanned inactive days, EXP dips a little
--     each day (much less than an active day earns) and never drops you a
--     level. The first active day back earns a welcome-back bonus.
--   * Values live in fitness_rules / fitness_forms / challenge_templates /
--     fitness_rewards so they can be tuned without code changes.
--
-- Rollback:
--   drop function if exists public.get_my_fitness, public.get_couple_fitness, public.ack_fitness_level,
--     public.set_fitness_rest_weekdays, public.add_fitness_rest_day, public.remove_fitness_rest_day,
--     public.equip_fitness_item, public.add_custom_challenge, public.archive_custom_challenge,
--     public.ascend_fitness, public.fitness_level_for, public.fitness_exp_for_level, public._fitness_rule,
--     public._fitness_sync, public._fitness_day_stats, public._fitness_active_days, public._fitness_streak,
--     public._fitness_inactive_run, public._fitness_day_multiplier, public._fitness_extra_awards, public._fitness_progress, public._fitness_is_rest,
--     public._fitness_form, public._fitness_view, public._fitness_companion, public._fitness_make_challenges;
--   drop table if exists public.fitness_exp_ledger, public.fitness_inventory, public.daily_challenges,
--     public.custom_challenges, public.fitness_rest_days, public.fitness_companions, public.fitness_rewards,
--     public.challenge_templates, public.fitness_forms, public.fitness_rules;

-- ---------------------------------------------------------------------------
-- Configuration
-- ---------------------------------------------------------------------------

create table public.fitness_rules (
  key         text primary key,
  amount      integer not null,
  description text not null
);

insert into public.fitness_rules (key, amount, description) values
  ('active_day',          15, 'Any exercise or activity logged that day'),
  ('reps_per_exp',        10, 'Reps for 1 EXP'),
  ('reps_cap',            40, 'Most EXP from reps in a day'),
  ('minutes_cap',         40, 'Most EXP from timed activity in a day (1 EXP a minute)'),
  ('steps_per_exp',      500, 'Steps for 1 EXP'),
  ('steps_cap',           30, 'Most EXP from steps in a day'),
  ('food_logged',          5, 'At least one meal logged (any meal, any size)'),
  ('water_goal',           5, 'Water target reached'),
  ('streak_week',         25, 'Every 7-day active streak (rest days keep a streak going)'),
  ('welcome_back',        20, 'First active day after a break'),
  ('challenge_easy',      15, 'Easy daily challenge'),
  ('challenge_medium',    25, 'Medium daily challenge'),
  ('challenge_hard',      40, 'Hard daily challenge'),
  ('custom_challenge',    15, 'A custom challenge completed (once a day each)'),
  ('decay_grace_days',     3, 'Unplanned inactive days before EXP starts to dip'),
  ('decay_small',          5, 'Daily dip in the first two weeks of a break'),
  ('decay_medium',        10, 'Daily dip after two weeks'),
  ('decay_large',         15, 'Daily dip after a month');

create table public.fitness_forms (
  key             text primary key,
  name            text not null,
  rank            smallint not null unique,
  min_level       integer not null,
  min_active_days smallint not null,  -- active days in the last 30
  description     text not null
);

insert into public.fitness_forms (key, name, rank, min_level, min_active_days, description) values
  ('normal',    'Normal',    0,   1,  0, 'Every journey starts here.'),
  ('fit',       'Fit',       1,  20,  8, 'Moving about twice a week, and it shows.'),
  ('buff',      'Buff',      2,  60, 12, 'Three times a week, month after month.'),
  ('strong',    'Strong',    3, 120, 16, 'Training is part of life now.'),
  ('legendary', 'Legendary', 4, 200, 20, 'Years of steady effort. Legendary.');

create table public.challenge_templates (
  key        text primary key,
  slot       smallint not null check (slot between 1 and 3),
  kind       text not null check (kind in ('reps', 'seconds', 'minutes', 'steps')),
  activity   text not null,   -- slug; 'own' = one of the person's own exercises
  title      text not null,
  base       integer not null,
  per_level  numeric not null,  -- added per level: progressive difficulty
  max_target integer not null,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  parity     smallint          -- null = any day; 0/1 = even/odd days only
);

insert into public.challenge_templates values
  ('own_reps',   1, 'reps',    'own',   'Reps of {name}',     10, 0.30,  200, 'easy',   null),
  ('plank',      2, 'seconds', 'plank', 'Hold a plank',       30, 0.90,  300, 'medium', null),
  ('steps',      3, 'steps',   'step',  'Walk {target} steps', 3000, 30, 12000, 'hard', 0),
  ('walk',       3, 'minutes', 'walk',  'Walk for {target} minutes', 15, 0.15, 60, 'hard', 1);

create table public.fitness_rewards (
  key           text primary key,
  name          text not null,
  slot          text not null check (slot in ('head', 'neck', 'paws', 'aura', 'background', 'style')),
  unlock_level  integer not null default 1,
  unlock_form   text references public.fitness_forms (key),
  unlock_ascension smallint not null default 0,
  sort          smallint not null default 0,
  description   text not null
);

insert into public.fitness_rewards (key, name, slot, unlock_level, unlock_form, unlock_ascension, sort, description) values
  ('style_classic', 'Classic',        'style',       1,   null,       0, 1, 'Just Xiaobaobao.'),
  ('style_cosy',    'Cosy knit',      'style',       1,   null,       0, 2, 'A chunky jumper for cosy days.'),
  ('style_slim',    'Slim tracksuit', 'style',       1,   null,       0, 3, 'A sleek track jacket.'),
  ('style_sporty',  'Team jersey',    'style',      15,   null,       0, 4, 'Number 1 jersey.'),
  ('bg_park',       'Park',           'background',  1,   null,       0, 1, 'Grass and sunshine.'),
  ('headband',      'Sweatband',      'head',        5,   null,       0, 1, 'For serious effort.'),
  ('wristbands',    'Wristbands',     'paws',       10,   null,       0, 1, 'Matching wristbands.'),
  ('towel',         'Gym towel',      'neck',       25,   null,       0, 1, 'Wipe the sweat, keep going.'),
  ('bg_gym',        'Gym',            'background', 30,   null,       0, 2, 'Racks and mats.'),
  ('cap',           'Sports cap',     'head',       40,   null,       0, 2, 'Shade for outdoor runs.'),
  ('dumbbell',      'Dumbbell',       'paws',       50,   null,       0, 2, 'A tiny pixel dumbbell.'),
  ('aura_spark',    'Spark aura',     'aura',        1,   'fit',      0, 1, 'Unlocked by reaching Fit.'),
  ('bg_beach',      'Beach',          'background', 80,   null,       0, 3, 'Sea breeze.'),
  ('medal',         'Gold medal',     'neck',      100,   null,       0, 2, 'Level 100!'),
  ('aura_wave',     'Wave aura',      'aura',        1,   'buff',     0, 2, 'Unlocked by reaching Buff.'),
  ('bg_mountain',   'Mountain',       'background',150,   null,       0, 4, 'You climbed this far.'),
  ('aura_flame',    'Flame aura',     'aura',        1,   'strong',   0, 3, 'Unlocked by reaching Strong.'),
  ('crown',         'Crown',          'head',      250,   null,       0, 3, 'Level 250 royalty.'),
  ('aura_gold',     'Golden aura',    'aura',        1,   'legendary',0, 4, 'Unlocked by reaching Legendary.'),
  ('bg_stars',      'Starry night',   'background',  1,   null,       1, 5, 'Unlocked by ascending.'),
  ('halo',          'Ascended halo',  'head',        1,   null,       1, 4, 'Unlocked by ascending.');

-- ---------------------------------------------------------------------------
-- Per-person state
-- ---------------------------------------------------------------------------

create table public.fitness_companions (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  couple_id        uuid not null references public.couples (id) on delete cascade,
  started_on       date not null,
  synced_through   date,
  highest_form     text not null default 'normal' references public.fitness_forms (key),
  ascensions       smallint not null default 0,
  last_ascended_on date,
  seen_level       integer not null default 1,
  seen_form        text not null default 'normal',
  rest_weekdays    smallint[] not null default '{}',  -- 0 = Sunday … 6 = Saturday
  equipped         jsonb not null default '{"style": "style_classic", "background": "bg_park"}'::jsonb,
  created_at       timestamptz not null default now()
);

create table public.fitness_rest_days (
  user_id  uuid not null references auth.users (id) on delete cascade,
  rest_on  date not null,
  added_at timestamptz not null default now(),
  primary key (user_id, rest_on)
);

create table public.fitness_exp_ledger (
  id         bigserial primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  day        date not null,
  source_key text not null,
  amount     integer not null,
  reason     text not null,
  detail     jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source_key)
);
create index fitness_exp_ledger_user_day_idx on public.fitness_exp_ledger (user_id, day);

create table public.daily_challenges (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  day         date not null,
  slot        smallint not null,
  template    text not null references public.challenge_templates (key),
  kind        text not null,
  activity    text not null,
  exercise_id uuid references public.exercises (id) on delete set null,
  title       text not null,
  target      integer not null,
  difficulty  text not null,
  exp         integer not null,
  unique (user_id, day, slot)
);

create table public.custom_challenges (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 60),
  kind        text not null check (kind in ('reps', 'seconds', 'minutes', 'steps')),
  activity    text not null check (activity ~ '^[a-z0-9]{1,40}$'),
  target      integer not null check (target between 1 and 100000),
  created_at  timestamptz not null default now(),
  archived_at timestamptz
);

create table public.fitness_inventory (
  user_id     uuid not null references auth.users (id) on delete cascade,
  reward_key  text not null references public.fitness_rewards (key),
  unlocked_at timestamptz not null default now(),
  primary key (user_id, reward_key)
);

alter table public.fitness_rules        enable row level security;
alter table public.fitness_forms        enable row level security;
alter table public.challenge_templates  enable row level security;
alter table public.fitness_rewards      enable row level security;
alter table public.fitness_companions   enable row level security;
alter table public.fitness_rest_days    enable row level security;
alter table public.fitness_exp_ledger   enable row level security;
alter table public.daily_challenges     enable row level security;
alter table public.custom_challenges    enable row level security;
alter table public.fitness_inventory    enable row level security;

revoke all on public.fitness_rules, public.fitness_forms, public.challenge_templates, public.fitness_rewards,
  public.fitness_companions, public.fitness_rest_days, public.fitness_exp_ledger, public.daily_challenges,
  public.custom_challenges, public.fitness_inventory
from anon, authenticated;

-- The rule tables are public knowledge (shown on the page); everything
-- personal is read through the RPCs below only.
grant select on public.fitness_rules, public.fitness_forms, public.challenge_templates, public.fitness_rewards
to authenticated;
create policy "rules readable" on public.fitness_rules for select to authenticated using (true);
create policy "forms readable" on public.fitness_forms for select to authenticated using (true);
create policy "templates readable" on public.challenge_templates for select to authenticated using (true);
create policy "rewards readable" on public.fitness_rewards for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- Level curve: going from level L to L+1 needs 40 + 3·L EXP.
-- Total EXP to reach level L = 1.5·L² + 38.5·L − 40 (level 300 ≈ 146,510).
-- ---------------------------------------------------------------------------

create or replace function public.fitness_exp_for_level(p_level integer)
returns integer
language sql immutable
set search_path = ''
as $$
  select (1.5 * l * l + 38.5 * l - 40)::integer from (select greatest(1, least(p_level, 300)) as l) x;
$$;

create or replace function public.fitness_level_for(p_total integer)
returns integer
language plpgsql immutable
set search_path = ''
as $$
declare
  v_level integer;
begin
  if p_total is null or p_total <= 0 then return 1; end if;
  v_level := floor((-38.5 + sqrt(38.5 * 38.5 + 6 * (40 + p_total))) / 3)::integer;
  v_level := greatest(1, least(300, v_level));
  -- Guard against rounding at the exact boundaries.
  while v_level < 300 and public.fitness_exp_for_level(v_level + 1) <= p_total loop v_level := v_level + 1; end loop;
  while v_level > 1 and public.fitness_exp_for_level(v_level) > p_total loop v_level := v_level - 1; end loop;
  return v_level;
end;
$$;

create or replace function public._fitness_rule(p_key text)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select amount from public.fitness_rules where key = p_key;
$$;

-- ---------------------------------------------------------------------------
-- Facts from the logs
-- ---------------------------------------------------------------------------

create or replace function public._fitness_is_rest(p_user_id uuid, p_day date, p_weekdays smallint[])
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select extract(dow from p_day)::smallint = any (coalesce(p_weekdays, '{}'))
      or exists (select 1 from public.fitness_rest_days where user_id = p_user_id and rest_on = p_day);
$$;

-- Activity on one day: reps, timed minutes, steps, meals and water.
create or replace function public._fitness_day_stats(p_user_id uuid, p_day date)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with reps as (
    select coalesce(sum(l.reps), 0) as n, count(*) as logs from public.exercise_logs l
     where l.user_id = p_user_id and l.workout_date = p_day and l.voided_at is null
  ),
  acts as (
    select coalesce(sum(a.amount) filter (where a.unit = 'reps'), 0) as reps,
           coalesce(sum(case a.unit when 'minutes' then a.amount when 'seconds' then a.amount / 60.0 else 0 end), 0) as minutes,
           coalesce(sum(a.amount) filter (where a.unit = 'steps'), 0) as steps,
           count(*) as logs
      from public.activity_logs a where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null
  )
  select jsonb_build_object(
    'active', (reps.logs + acts.logs) > 0,
    'reps', reps.n + acts.reps,
    'minutes', round(acts.minutes, 1),
    'steps', acts.steps,
    'food', exists (select 1 from public.food_entries e where e.user_id = p_user_id and e.log_date = p_day and e.deleted_at is null),
    'water_goal', coalesce((select sum(w.ml) from public.water_logs w where w.user_id = p_user_id and w.log_date = p_day)
                            >= (public._target_on(p_user_id, p_day) ->> 'water_ml')::numeric, false))
  from reps, acts;
$$;

-- Progress towards a challenge on a day, from the logs only.
create or replace function public._fitness_progress(p_user_id uuid, p_day date, p_kind text, p_activity text, p_exercise_id uuid)
returns numeric
language sql stable security definer
set search_path = ''
as $$
  select case p_kind
    when 'reps' then
      coalesce((select sum(l.reps) from public.exercise_logs l join public.exercises x on x.id = l.exercise_id
                 where l.user_id = p_user_id and l.workout_date = p_day and l.voided_at is null
                   and (l.exercise_id = p_exercise_id or x.slug = p_activity)), 0)
      + coalesce((select sum(a.amount) from public.activity_logs a
                   where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null
                     and a.unit = 'reps' and a.activity = p_activity), 0)
    when 'seconds' then
      coalesce((select sum(case a.unit when 'seconds' then a.amount when 'minutes' then a.amount * 60 end)
                  from public.activity_logs a
                 where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null and a.activity = p_activity), 0)
    when 'minutes' then
      coalesce((select sum(case a.unit when 'minutes' then a.amount when 'seconds' then a.amount / 60.0 end)
                  from public.activity_logs a
                 where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null and a.activity = p_activity), 0)
    when 'steps' then
      coalesce((select sum(a.amount) from public.activity_logs a
                 where a.user_id = p_user_id and a.log_date = p_day and a.voided_at is null and a.unit = 'steps'), 0)
  end;
$$;

-- Days with any exercise or activity, as an array (loaded once per sync).
create or replace function public._fitness_active_days(p_user_id uuid, p_from date, p_to date)
returns date[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct d order by d), '{}') from (
    select workout_date as d from public.exercise_logs
     where user_id = p_user_id and voided_at is null and workout_date between p_from and p_to
    union
    select log_date from public.activity_logs
     where user_id = p_user_id and voided_at is null and log_date between p_from and p_to) x;
$$;

-- Active days in a row up to p_day (rest days neither break nor count).
create or replace function public._fitness_streak(p_day date, p_active date[], p_weekdays smallint[], p_rest date[], p_start date)
returns integer
language plpgsql immutable
set search_path = ''
as $$
declare
  v_d date := p_day;
  v_n integer := 0;
begin
  while v_d >= p_start loop
    if v_d = any (p_active) then
      v_n := v_n + 1;
    elsif not (extract(dow from v_d)::smallint = any (p_weekdays) or v_d = any (p_rest)) then
      exit;
    end if;
    v_d := v_d - 1;
  end loop;
  return v_n;
end;
$$;

-- Unplanned inactive days between the last active day before p_day and
-- the day before p_day.
create or replace function public._fitness_inactive_run(p_day date, p_active date[], p_weekdays smallint[], p_rest date[], p_start date)
returns integer
language plpgsql immutable
set search_path = ''
as $$
declare
  v_d date := p_day - 1;
  v_n integer := 0;
begin
  while v_d >= p_start and not (v_d = any (p_active)) loop
    if not (extract(dow from v_d)::smallint = any (p_weekdays) or v_d = any (p_rest)) then v_n := v_n + 1; end if;
    v_d := v_d - 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public._fitness_form(p_level integer, p_active_days integer)
returns text
language sql stable security definer
set search_path = ''
as $$
  select key from public.fitness_forms
   where min_level <= p_level and min_active_days <= p_active_days
   order by rank desc limit 1;
$$;

create or replace function public._fitness_companion(p_user_id uuid)
returns public.fitness_companions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.fitness_companions;
  v_couple uuid := public._user_couple(p_user_id);
  v_today date;
begin
  select * into v_row from public.fitness_companions where user_id = p_user_id;
  if v_row.user_id is not null then return v_row; end if;
  if v_couple is null then raise exception 'Join a couple space first.' using errcode = '42501'; end if;
  v_today := public.couple_today(v_couple);
  -- Count the last two weeks so earlier exercise isn't lost.
  insert into public.fitness_companions (user_id, couple_id, started_on)
  values (p_user_id, v_couple, v_today - 14)
  on conflict (user_id) do nothing;
  insert into public.fitness_inventory (user_id, reward_key)
  select p_user_id, key from public.fitness_rewards
   where unlock_level <= 1 and unlock_form is null and unlock_ascension = 0
  on conflict do nothing;
  select * into v_row from public.fitness_companions where user_id = p_user_id;
  return v_row;
end;
$$;

-- Today's challenges (none on a rest day). Targets grow with level.
create or replace function public._fitness_make_challenges(p_user_id uuid, p_day date, p_level integer)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_template public.challenge_templates;
  v_exercise public.exercises;
  v_target integer;
  v_title text;
  v_activity text;
begin
  for v_template in
    select * from public.challenge_templates t
     where t.parity is null or t.parity = (p_day - date '2000-01-01') % 2
     order by t.slot
  loop
    if exists (select 1 from public.daily_challenges where user_id = p_user_id and day = p_day and slot = v_template.slot) then
      continue;
    end if;
    v_target := least(v_template.max_target, round(v_template.base + v_template.per_level * (p_level - 1)))::integer;
    v_activity := v_template.activity;
    v_exercise := null;
    if v_template.activity = 'own' then
      select * into v_exercise from public.exercises x
       where x.user_id = p_user_id and x.archived_at is null
       order by md5(x.id::text || p_day::text) limit 1;
      v_activity := coalesce(v_exercise.slug, 'squat');
    end if;
    if v_template.kind = 'steps' then v_target := (round(v_target / 500.0) * 500)::integer; end if;
    v_title := replace(replace(v_template.title, '{name}', coalesce(v_exercise.name, 'squats')), '{target}', v_target::text);
    insert into public.daily_challenges (user_id, day, slot, template, kind, activity, exercise_id, title, target, difficulty, exp)
    values (p_user_id, p_day, v_template.slot, v_template.key, v_template.kind, v_activity, v_exercise.id, v_title, v_target,
            v_template.difficulty, public._fitness_rule('challenge_' || v_template.difficulty))
    on conflict (user_id, day, slot) do nothing;
  end loop;
end;
$$;

-- Hooks for later migrations (couple challenges and events replace these).
create or replace function public._fitness_day_multiplier(p_couple_id uuid, p_day date)
returns numeric
language sql stable security definer
set search_path = ''
as $$
  select 1::numeric;
$$;

create or replace function public._fitness_extra_awards(p_user_id uuid, p_couple_id uuid, p_since date)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  return;
end;
$$;

-- ---------------------------------------------------------------------------
-- The sync: turns logs into ledger rows, idempotently.
-- Recomputes from a week before the last sync (late logs count), never
-- before the companion started or the last ascension.
-- ---------------------------------------------------------------------------

create or replace function public._fitness_sync(p_user_id uuid)
returns public.fitness_companions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_c public.fitness_companions := public._fitness_companion(p_user_id);
  v_today date := public.couple_today(v_c.couple_id);
  v_from date;
  v_day date;
  v_stats jsonb;
  v_amount integer;
  v_detail jsonb;
  v_total integer;
  v_floor integer;
  v_active date[];
  v_rest date[];
  v_is_rest boolean;
  v_run integer;
  v_rate integer;
  v_streak integer;
  v_grace integer := public._fitness_rule('decay_grace_days');
  v_level integer;
  v_active30 integer;
  v_form text;
  v_ch record;
  v_progress numeric;
  v_mult numeric;
begin
  -- Lock order: the couple first, then the person. Both partners' syncs
  -- (and couple challenge settlement) take the couple lock first, so they
  -- queue instead of deadlocking.
  perform pg_advisory_xact_lock(hashtext('couple-fitness:' || v_c.couple_id::text));
  perform pg_advisory_xact_lock(hashtext('fitness:' || p_user_id::text));
  select * into v_c from public.fitness_companions where user_id = p_user_id;
  v_from := greatest(v_c.started_on, coalesce(v_c.last_ascended_on + 1, v_c.started_on),
                     coalesce(v_c.synced_through - 7, v_c.started_on));
  v_active := public._fitness_active_days(p_user_id, v_c.started_on, v_today);
  v_rest := coalesce((select array_agg(rest_on) from public.fitness_rest_days where user_id = p_user_id), '{}');

  v_day := v_from;
  while v_day <= v_today loop
    v_stats := public._fitness_day_stats(p_user_id, v_day);

    -- Activity EXP for the day (recomputed: late or voided logs are reflected).
    v_detail := jsonb_build_object(
      'active', case when (v_stats ->> 'active')::boolean then public._fitness_rule('active_day') else 0 end,
      'reps', least(public._fitness_rule('reps_cap'), floor((v_stats ->> 'reps')::numeric / public._fitness_rule('reps_per_exp'))),
      'minutes', least(public._fitness_rule('minutes_cap'), floor((v_stats ->> 'minutes')::numeric)),
      'steps', least(public._fitness_rule('steps_cap'), floor((v_stats ->> 'steps')::numeric / public._fitness_rule('steps_per_exp'))),
      'food', case when (v_stats ->> 'food')::boolean then public._fitness_rule('food_logged') else 0 end,
      'water', case when (v_stats ->> 'water_goal')::boolean then public._fitness_rule('water_goal') else 0 end);
    v_amount := (select sum(value::numeric)::integer from jsonb_each_text(v_detail));
    v_mult := public._fitness_day_multiplier(v_c.couple_id, v_day);
    if v_amount > 0 and v_mult > 1 then
      v_amount := round(v_amount * v_mult)::integer;
      v_detail := v_detail || jsonb_build_object('multiplier', v_mult);
    end if;
    if v_amount > 0 then
      insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason, detail)
      values (p_user_id, v_day, 'day:' || v_day, v_amount, 'Daily activity', v_detail || jsonb_build_object('stats', v_stats))
      on conflict (user_id, source_key) do update
        set amount = excluded.amount, detail = excluded.detail, updated_at = now()
        where public.fitness_exp_ledger.amount is distinct from excluded.amount
           or public.fitness_exp_ledger.detail is distinct from excluded.detail;
    else
      delete from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'day:' || v_day;
    end if;

    -- Challenges completed that day.
    for v_ch in select * from public.daily_challenges where user_id = p_user_id and day = v_day loop
      v_progress := public._fitness_progress(p_user_id, v_day, v_ch.kind, v_ch.activity, v_ch.exercise_id);
      if v_progress >= v_ch.target then
        insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
        values (p_user_id, v_day, 'challenge:' || v_ch.id, v_ch.exp, 'Challenge: ' || v_ch.title)
        on conflict (user_id, source_key) do nothing;
      else
        delete from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'challenge:' || v_ch.id;
      end if;
    end loop;
    for v_ch in select * from public.custom_challenges
                 where user_id = p_user_id and created_at::date <= v_day and (archived_at is null or archived_at::date >= v_day) loop
      v_progress := public._fitness_progress(p_user_id, v_day, v_ch.kind, v_ch.activity, null);
      if v_progress >= v_ch.target then
        insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
        values (p_user_id, v_day, 'custom:' || v_ch.id || ':' || v_day, public._fitness_rule('custom_challenge'), 'Custom: ' || v_ch.title)
        on conflict (user_id, source_key) do nothing;
      else
        delete from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'custom:' || v_ch.id || ':' || v_day;
      end if;
    end loop;

    -- Breaks and streaks (planned rest days are neutral).
    v_run := public._fitness_inactive_run(v_day, v_active, v_c.rest_weekdays, v_rest, v_c.started_on);
    v_is_rest := extract(dow from v_day)::smallint = any (v_c.rest_weekdays) or v_day = any (v_rest);

    if v_day = any (v_active) then
      delete from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'decay:' || v_day;
      if v_run >= v_grace and exists (select 1 from unnest(v_active) a where a < v_day) then
        insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
        values (p_user_id, v_day, 'back:' || v_day, public._fitness_rule('welcome_back'), 'Welcome back!')
        on conflict (user_id, source_key) do nothing;
      else
        delete from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'back:' || v_day;
      end if;
      v_streak := public._fitness_streak(v_day, v_active, v_c.rest_weekdays, v_rest, v_c.started_on);
      if v_streak > 0 and v_streak % 7 = 0 then
        insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason, detail)
        values (p_user_id, v_day, 'streak:' || v_day, public._fitness_rule('streak_week'), v_streak || '-day streak',
                jsonb_build_object('streak', v_streak))
        on conflict (user_id, source_key) do nothing;
      else
        delete from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'streak:' || v_day;
      end if;
    elsif v_day < v_today and not v_is_rest and v_run + 1 > v_grace then
      -- A gentle dip, never below the start of the current level. Written once.
      if not exists (select 1 from public.fitness_exp_ledger where user_id = p_user_id and source_key = 'decay:' || v_day) then
        v_rate := case when v_run + 1 <= 14 then public._fitness_rule('decay_small')
                       when v_run + 1 <= 30 then public._fitness_rule('decay_medium')
                       else public._fitness_rule('decay_large') end;
        select coalesce(sum(amount), 0) into v_total from public.fitness_exp_ledger where user_id = p_user_id and day <= v_day;
        v_floor := public.fitness_exp_for_level(public.fitness_level_for(v_total));
        v_amount := least(v_rate, greatest(0, v_total - v_floor));
        if v_amount > 0 then
          insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason, detail)
          values (p_user_id, v_day, 'decay:' || v_day, -v_amount, 'Resting EXP dipped a little',
                  jsonb_build_object('inactive_days', v_run + 1))
          on conflict (user_id, source_key) do nothing;
        end if;
      end if;
    else
      -- Rest day, within the grace period, or today: no dip (removes one a
      -- late log or a newly planned rest day made obsolete).
      delete from public.fitness_exp_ledger where user_id = p_user_id and source_key in ('decay:' || v_day, 'streak:' || v_day, 'back:' || v_day);
    end if;
    v_day := v_day + 1;
  end loop;

  -- Awards from other features (couple challenges), then level, form and rewards.
  perform public._fitness_extra_awards(p_user_id, v_c.couple_id, coalesce(v_c.last_ascended_on + 1, v_c.started_on));
  select coalesce(sum(amount), 0) into v_total from public.fitness_exp_ledger where user_id = p_user_id;
  v_level := public.fitness_level_for(v_total);
  select count(distinct d) into v_active30 from (
    select workout_date as d from public.exercise_logs where user_id = p_user_id and voided_at is null
       and workout_date between v_today - 29 and v_today
    union select log_date from public.activity_logs where user_id = p_user_id and voided_at is null
       and log_date between v_today - 29 and v_today) x;
  v_form := public._fitness_form(v_level, v_active30);
  if (select rank from public.fitness_forms where key = v_form) > (select rank from public.fitness_forms where key = v_c.highest_form) then
    update public.fitness_companions set highest_form = v_form where user_id = p_user_id;
  end if;
  update public.fitness_companions set synced_through = v_today where user_id = p_user_id;

  insert into public.fitness_inventory (user_id, reward_key)
  select p_user_id, r.key from public.fitness_rewards r
    left join public.fitness_forms f on f.key = r.unlock_form
   where r.unlock_level <= v_level
     and r.unlock_ascension <= v_c.ascensions
     and (r.unlock_form is null
          or f.rank <= (select ff.rank from public.fitness_forms ff
                         join public.fitness_companions c on c.highest_form = ff.key where c.user_id = p_user_id))
  on conflict do nothing;

  if not public._fitness_is_rest(p_user_id, v_today, v_c.rest_weekdays) then
    perform public._fitness_make_challenges(p_user_id, v_today, v_level);
  end if;

  select * into v_c from public.fitness_companions where user_id = p_user_id;
  return v_c;
end;
$$;

-- The companion as the page shows it. p_full = false for the partner view.
create or replace function public._fitness_view(p_user_id uuid, p_full boolean)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_c public.fitness_companions := public._fitness_sync(p_user_id);
  v_today date := public.couple_today(v_c.couple_id);
  v_total integer;
  v_level integer;
  v_floor integer;
  v_next integer;
  v_active30 integer;
  v_form public.fitness_forms;
  v_next_form public.fitness_forms;
  v_streak integer := 0;
  v_inactive integer := 0;
  v_active date[];
  v_rest_days date[];
begin
  select coalesce(sum(amount), 0) into v_total from public.fitness_exp_ledger where user_id = p_user_id;
  v_level := public.fitness_level_for(v_total);
  v_floor := public.fitness_exp_for_level(v_level);
  v_next := case when v_level < 300 then public.fitness_exp_for_level(v_level + 1) end;
  select count(distinct d) into v_active30 from (
    select workout_date as d from public.exercise_logs where user_id = p_user_id and voided_at is null
       and workout_date between v_today - 29 and v_today
    union select log_date from public.activity_logs where user_id = p_user_id and voided_at is null
       and log_date between v_today - 29 and v_today) x;
  select * into v_form from public.fitness_forms where key = v_c.highest_form;
  select * into v_next_form from public.fitness_forms where rank = v_form.rank + 1;

  -- Current streak (today counts once active; rest days are neutral) and
  -- unplanned inactive days since the last activity.
  v_active := public._fitness_active_days(p_user_id, v_c.started_on, v_today);
  v_rest_days := coalesce((select array_agg(rest_on) from public.fitness_rest_days where user_id = p_user_id), '{}');
  v_streak := public._fitness_streak(case when v_today = any (v_active) then v_today else v_today - 1 end,
                                     v_active, v_c.rest_weekdays, v_rest_days, v_c.started_on);
  v_inactive := case when v_today = any (v_active) then 0
                     else public._fitness_inactive_run(v_today, v_active, v_c.rest_weekdays, v_rest_days, v_c.started_on) end;

  return jsonb_build_object(
    'user_id', p_user_id,
    'display_name', (select display_name from public.profiles where id = p_user_id),
    'level', v_level,
    'total_exp', v_total,
    'exp_in_level', v_total - v_floor,
    'exp_for_next', case when v_next is not null then v_next - v_floor end,
    'max_level', v_level >= 300,
    'form', jsonb_build_object('key', v_form.key, 'name', v_form.name, 'rank', v_form.rank, 'description', v_form.description),
    'next_form', case when v_next_form.key is not null then jsonb_build_object(
      'key', v_next_form.key, 'name', v_next_form.name, 'min_level', v_next_form.min_level,
      'min_active_days', v_next_form.min_active_days, 'description', v_next_form.description) end,
    'active_days_30', v_active30,
    'streak', v_streak,
    'ascensions', v_c.ascensions,
    'equipped', v_c.equipped,
    'rest_today', public._fitness_is_rest(p_user_id, v_today, v_c.rest_weekdays),
    'today', v_today
  ) || case when not p_full then '{}'::jsonb else jsonb_build_object(
    'inactive_days', v_inactive,
    'can_ascend', v_level >= 300,
    'level_up', case when v_level > v_c.seen_level then jsonb_build_object('from', v_c.seen_level, 'to', v_level) end,
    'form_up', case when v_c.highest_form <> v_c.seen_form then v_form.name end,
    'rest_weekdays', to_jsonb(v_c.rest_weekdays),
    'rest_days', coalesce((select jsonb_agg(rest_on order by rest_on) from public.fitness_rest_days
                            where user_id = p_user_id and rest_on >= v_today), '[]'::jsonb),
    'challenges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', ch.id, 'slot', ch.slot, 'title', ch.title, 'kind', ch.kind, 'activity', ch.activity,
        'exercise_id', ch.exercise_id, 'target', ch.target, 'difficulty', ch.difficulty, 'exp', ch.exp,
        'progress', public._fitness_progress(p_user_id, v_today, ch.kind, ch.activity, ch.exercise_id),
        'done', exists (select 1 from public.fitness_exp_ledger l where l.user_id = p_user_id and l.source_key = 'challenge:' || ch.id))
        order by ch.slot)
      from public.daily_challenges ch where ch.user_id = p_user_id and ch.day = v_today), '[]'::jsonb),
    'custom_challenges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', cc.id, 'title', cc.title, 'kind', cc.kind, 'activity', cc.activity, 'target', cc.target,
        'exercise_id', case when cc.kind = 'reps' then (select x.id from public.exercises x where x.user_id = p_user_id
                                                         and x.slug = cc.activity and x.archived_at is null limit 1) end,
        'exp', public._fitness_rule('custom_challenge'),
        'progress', public._fitness_progress(p_user_id, v_today, cc.kind, cc.activity, null),
        'done', exists (select 1 from public.fitness_exp_ledger l where l.user_id = p_user_id
                          and l.source_key = 'custom:' || cc.id || ':' || v_today)) order by cc.created_at)
      from public.custom_challenges cc where cc.user_id = p_user_id and cc.archived_at is null), '[]'::jsonb),
    'inventory', coalesce((select jsonb_agg(jsonb_build_object(
        'key', r.key, 'name', r.name, 'slot', r.slot, 'description', r.description,
        'unlock_level', r.unlock_level, 'unlock_form', r.unlock_form, 'unlock_ascension', r.unlock_ascension,
        'owned', i.reward_key is not null) order by r.slot, r.sort)
      from public.fitness_rewards r
      left join public.fitness_inventory i on i.reward_key = r.key and i.user_id = p_user_id), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('day', l.day, 'amount', l.amount, 'reason', l.reason)
                                         order by l.day desc, l.id desc)
      from (select * from public.fitness_exp_ledger where user_id = p_user_id and amount <> 0
             order by day desc, id desc limit 12) l), '[]'::jsonb),
    'forms', (select jsonb_agg(jsonb_build_object('key', key, 'name', name, 'rank', rank, 'min_level', min_level,
                'min_active_days', min_active_days) order by rank) from public.fitness_forms),
    'rules', (select jsonb_object_agg(key, amount) from public.fitness_rules)
  ) end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Website RPCs
-- ---------------------------------------------------------------------------

create or replace function public.get_my_fitness()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  return public._fitness_view(auth.uid(), true);
end;
$$;

-- Both partners' companions (level, form, outfit, streak): no health data.
create or replace function public.get_couple_fitness()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
begin
  return jsonb_build_object('members', (
    select jsonb_agg(public._fitness_view(m.user_id, false) || jsonb_build_object('is_me', m.user_id = auth.uid())
                     order by (m.user_id = auth.uid()) desc, m.joined_at)
      from public.couple_members m where m.couple_id = v_couple));
end;
$$;

create or replace function public.ack_fitness_level()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_total integer;
begin
  perform public._require_member();
  select coalesce(sum(amount), 0) into v_total from public.fitness_exp_ledger where user_id = auth.uid();
  update public.fitness_companions
     set seen_level = public.fitness_level_for(v_total), seen_form = highest_form
   where user_id = auth.uid();
end;
$$;

create or replace function public.set_fitness_rest_weekdays(p_weekdays smallint[])
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_days smallint[];
begin
  perform public._require_member();
  perform public._fitness_companion(auth.uid());
  select coalesce(array_agg(distinct d order by d), '{}') into v_days from unnest(coalesce(p_weekdays, '{}')) d;
  if exists (select 1 from unnest(v_days) d where d not between 0 and 6) then
    raise exception 'Unknown weekday.' using errcode = '22023';
  end if;
  if cardinality(v_days) > 3 then
    raise exception 'Pick up to 3 weekly rest days.' using errcode = '22023';
  end if;
  update public.fitness_companions set rest_weekdays = v_days where user_id = auth.uid();
  return to_jsonb(v_days);
end;
$$;

-- One-off rest days are planned: today or later, up to 60 days ahead, at
-- most 6 in any 30 days.
create or replace function public.add_fitness_rest_day(p_date date)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_today date := public.couple_today(v_couple);
begin
  perform public._fitness_companion(auth.uid());
  if p_date is null or p_date < v_today or p_date > v_today + 60 then
    raise exception 'Plan rest days from today up to 60 days ahead.' using errcode = '22023';
  end if;
  if (select count(*) from public.fitness_rest_days
       where user_id = auth.uid() and rest_on between p_date - 29 and p_date + 29) >= 6 then
    raise exception 'That''s plenty of extra rest days for one month: weekly rest days may suit you better.' using errcode = '22023';
  end if;
  insert into public.fitness_rest_days (user_id, rest_on) values (auth.uid(), p_date) on conflict do nothing;
end;
$$;

create or replace function public.remove_fitness_rest_day(p_date date)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
begin
  -- Only future plans can be removed (past rest days stay as they were).
  delete from public.fitness_rest_days
   where user_id = auth.uid() and rest_on = p_date and rest_on > public.couple_today(v_couple);
end;
$$;

create or replace function public.equip_fitness_item(p_slot text, p_key text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_equipped jsonb;
begin
  perform public._require_member();
  perform public._fitness_companion(auth.uid());
  if p_slot not in ('head', 'neck', 'paws', 'aura', 'background', 'style') then
    raise exception 'Unknown slot.' using errcode = '22023';
  end if;
  if p_key is not null then
    if not exists (select 1 from public.fitness_rewards where key = p_key and slot = p_slot) then
      raise exception 'That item doesn''t go there.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.fitness_inventory where user_id = auth.uid() and reward_key = p_key) then
      raise exception 'Unlock it first.' using errcode = '42501';
    end if;
  end if;
  if p_slot = 'style' and p_key is null then p_key := 'style_classic'; end if;
  update public.fitness_companions
     set equipped = case when p_key is null then equipped - p_slot else equipped || jsonb_build_object(p_slot, p_key) end
   where user_id = auth.uid()
  returning equipped into v_equipped;
  return v_equipped;
end;
$$;

create or replace function public.add_custom_challenge(p_title text, p_activity text, p_kind text, p_target integer)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_slug text := public.exercise_slug(p_activity);
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_row public.custom_challenges;
begin
  perform public._require_member();
  perform public._fitness_companion(auth.uid());
  if p_kind not in ('reps', 'seconds', 'minutes', 'steps') then
    raise exception 'Choose reps, seconds, minutes or steps.' using errcode = '22023';
  end if;
  if p_kind = 'steps' then v_slug := 'step'; end if;
  if v_slug is null or v_slug = '' then
    raise exception 'Name the exercise or activity (letters or numbers).' using errcode = '22023';
  end if;
  if p_target is null or p_target < 1 or p_target > (case p_kind when 'steps' then 50000 when 'seconds' then 7200
                                                             when 'minutes' then 300 else 2000 end) then
    raise exception 'That target is out of range.' using errcode = '22023';
  end if;
  if (select count(*) from public.custom_challenges where user_id = auth.uid() and archived_at is null) >= 5 then
    raise exception 'You can have 5 custom challenges at a time. Archive one first.' using errcode = '22023';
  end if;
  insert into public.custom_challenges (user_id, title, kind, activity, target)
  values (auth.uid(), left(coalesce(v_title, p_activity), 60), p_kind, v_slug, p_target)
  returning * into v_row;
  return to_jsonb(v_row) - 'user_id';
end;
$$;

create or replace function public.archive_custom_challenge(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  update public.custom_challenges set archived_at = now()
   where id = p_id and user_id = auth.uid() and archived_at is null;
end;
$$;

-- Ascension: at level 300, start again from level 1 with a star, the halo
-- and the starry background. Rewards, forms and history are kept.
create or replace function public.ascend_fitness(p_confirm text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_c public.fitness_companions;
  v_total integer;
  v_today date;
begin
  perform public._require_member();
  v_c := public._fitness_sync(auth.uid());
  if p_confirm is distinct from 'ASCEND' then
    raise exception 'Type ASCEND to confirm.' using errcode = '22023';
  end if;
  select coalesce(sum(amount), 0) into v_total from public.fitness_exp_ledger where user_id = auth.uid();
  if public.fitness_level_for(v_total) < 300 then
    raise exception 'Ascension unlocks at level 300.' using errcode = '22023';
  end if;
  v_today := public.couple_today(v_c.couple_id);
  insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
  values (auth.uid(), v_today, 'ascend:' || (v_c.ascensions + 1), -v_total, 'Ascended! A new journey begins');
  update public.fitness_companions
     set ascensions = ascensions + 1, last_ascended_on = v_today, seen_level = 1, synced_through = v_today
   where user_id = auth.uid();
  perform public._fitness_sync(auth.uid());
  return public._fitness_view(auth.uid(), true);
end;
$$;

-- Health data deletion also clears the companion (it is built from health logs).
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
end;
$$;

revoke all on function public._fitness_rule(text), public._fitness_active_days(uuid, date, date),
  public._fitness_day_multiplier(uuid, date), public._fitness_extra_awards(uuid, uuid, date),
  public._fitness_streak(date, date[], smallint[], date[], date), public._fitness_inactive_run(date, date[], smallint[], date[], date), public._fitness_is_rest(uuid, date, smallint[]),
  public._fitness_day_stats(uuid, date), public._fitness_progress(uuid, date, text, text, uuid),
  public._fitness_form(integer, integer), public._fitness_companion(uuid),
  public._fitness_make_challenges(uuid, date, integer), public._fitness_sync(uuid), public._fitness_view(uuid, boolean)
from public, anon, authenticated;

revoke all on function public.get_my_fitness(), public.get_couple_fitness(), public.ack_fitness_level(),
  public.set_fitness_rest_weekdays(smallint[]), public.add_fitness_rest_day(date), public.remove_fitness_rest_day(date),
  public.equip_fitness_item(text, text), public.add_custom_challenge(text, text, text, integer),
  public.archive_custom_challenge(uuid), public.ascend_fitness(text), public.delete_my_health_data(text)
from public, anon;
grant execute on function public.get_my_fitness(), public.get_couple_fitness(), public.ack_fitness_level(),
  public.set_fitness_rest_weekdays(smallint[]), public.add_fitness_rest_day(date), public.remove_fitness_rest_day(date),
  public.equip_fitness_item(text, text), public.add_custom_challenge(text, text, text, integer),
  public.archive_custom_challenge(uuid), public.ascend_fitness(text), public.delete_my_health_data(text),
  public.fitness_level_for(integer), public.fitness_exp_for_level(integer)
to authenticated;
