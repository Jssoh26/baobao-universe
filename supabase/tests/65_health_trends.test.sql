-- Health trends: buckets by hour/day/week/month/year, missing = null (not 0),
-- averages over logged days only, days on target, privacy.
-- Uses a fresh couple T (t1, t2) in Singapore; b1 (another couple) as outsider.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
insert into auth.users (email) values ('t1@test'), ('t2@test') on conflict do nothing;
create temporary table tr (k text primary key, v text);
grant all on tr to authenticated;

select tests.act_as('t1@test');
select null from public.create_couple('Trends', 'Asia/Singapore', 'Tia');
insert into tr select 'invite', token from public.create_couple_invite(72);
insert into tr select 'today', public.couple_today(public.current_couple_id())::text;
select null from public.save_my_health_profile(jsonb_build_object(
  'birth_date', '1990-01-01', 'sex', 'female', 'height_cm', 165, 'weight_kg', 60, 'activity_level', 'moderate', 'goal', 'maintain'));
select tests.act_as('t2@test');
select null from public.accept_couple_invite((select v from tr where k = 'invite'), 'Tom');
reset role; select tests.clear_claims();

-- t1's data, written directly with fixed dates (T = today).
--   T-1: 1,500 kcal (on target), 40 g protein, 30 min walk, 1,000 ml water, 59.5 kg
--   T-2: nothing at all
--   T-3: 3,000 kcal (over), weight 60.0
--   T-40 (another month): 1,800 kcal
-- A target effective long ago so every day has one.
update public.nutrition_targets set effective_from = (select v::date from tr where k = 'today') - 400
 where user_id = tests.user_id('t1@test');
insert into tr select 'target', calories::text from public.nutrition_targets where user_id = tests.user_id('t1@test');

select null from public._record_food_entry(tests.user_id('t1@test'), 'lunch',
  '[{"name":"Rice","calories":1000,"protein_g":25},{"name":"Fish","calories":500,"protein_g":15}]', null, 'web', 'tr-1',
  ((select v::date from tr where k = 'today') - 1 + time '12:30') at time zone 'Asia/Singapore', false, null,
  (select v::date from tr where k = 'today') - 1);
select null from public._record_food_entry(tests.user_id('t1@test'), 'dinner',
  '[{"name":"Feast","calories":3000}]', null, 'web', 'tr-3', now(), false, null,
  (select v::date from tr where k = 'today') - 3);
insert into public.food_entries (user_id, couple_id, log_date, eaten_at, meal, source, idempotency_key)
select tests.user_id('t1@test'), public._user_couple(tests.user_id('t1@test')), (select v::date from tr where k = 'today') - 40,
       now() - interval '40 days', 'lunch', 'web', 'tr-40';
insert into public.food_items (entry_id, user_id, position, name, calories)
select id, user_id, 1, 'Old lunch', 1800 from public.food_entries where idempotency_key = 'tr-40';
select null from public._record_activity(tests.user_id('t1@test'), 'walk', 'minutes', 30, 'web', 'tr-act',
  (select v::date from tr where k = 'today') - 1);
insert into public.water_logs (user_id, couple_id, log_date, ml, idempotency_key)
select tests.user_id('t1@test'), public._user_couple(tests.user_id('t1@test')), (select v::date from tr where k = 'today') - 1, 1000, 'tr-w';
insert into public.weight_logs (user_id, couple_id, log_date, weight_kg)
select tests.user_id('t1@test'), public._user_couple(tests.user_id('t1@test')), d, kg
  from (values ((select v::date from tr where k = 'today') - 1, 59.5), ((select v::date from tr where k = 'today') - 3, 60.0)) v(d, kg)
on conflict (user_id, log_date) do update set weight_kg = excluded.weight_kg;

-- ------------------------------------------------------------ week (daily buckets)
select tests.act_as('t1@test');
insert into tr select 'week', public.get_health_trends('day')::text;
select tests.ok(jsonb_array_length((select v::jsonb from tr where k = 'week') -> 'buckets') = 7, 'week view has 7 days');
select tests.ok((select b ->> 'kcal' from jsonb_array_elements((select v::jsonb from tr where k = 'week') -> 'buckets') b
                  where (b ->> 'start')::date = (select v::date from tr where k = 'today') - 2) is null,
  'a day with nothing logged is null, not 0');
select tests.ok((select (b ->> 'kcal')::int = 1500 and (b ->> 'protein_g')::numeric = 40 and (b ->> 'on_target_days')::int = 1
                        and (b ->> 'active_days')::int = 1 and (b ->> 'burned_kcal')::int > 0 and (b ->> 'exercise_min')::int = 30
                        and (b ->> 'water_ml')::int = 1000 and (b ->> 'weight_kg')::numeric = 59.5
                   from jsonb_array_elements((select v::jsonb from tr where k = 'week') -> 'buckets') b
                  where (b ->> 'start')::date = (select v::date from tr where k = 'today') - 1),
  'a logged day carries calories, protein, target status, exercise, water and weight');
select tests.ok((select (b ->> 'over_days')::int = 1 and b ->> 'burned_kcal' is null and (b ->> 'active_days')::int = 0
                   from jsonb_array_elements((select v::jsonb from tr where k = 'week') -> 'buckets') b
                  where (b ->> 'start')::date = (select v::date from tr where k = 'today') - 3),
  'an over day is counted; no exercise is null burned, not 0');
select tests.ok((select (b ->> 'target_kcal')::int = (select v::int from tr where k = 'target')
                   from jsonb_array_elements((select v::jsonb from tr where k = 'week') -> 'buckets') b
                  where (b ->> 'start')::date = (select v::date from tr where k = 'today')),
  'the target is known even on days without food');
select tests.ok(jsonb_array_length((select v::jsonb from tr where k = 'week') -> 'days') = 7, 'daily rows for patterns');

-- ------------------------------------------------------------ longer ranges
select tests.ok((select (b ->> 'kcal')::int = 2250 and (b ->> 'food_days')::int = 2
                   from jsonb_array_elements(public.get_health_trends('week') -> 'buckets') b
                  where (b ->> 'food_days')::int = 2
                  limit 1)
                or (select count(*) from jsonb_array_elements(public.get_health_trends('week') -> 'buckets') b
                     where (b ->> 'food_days')::int = 1) = 2,
  'weekly average is over logged days only (or the two days fall in different weeks)');
select tests.ok(jsonb_array_length(public.get_health_trends('week') -> 'buckets') between 13 and 14, 'about 13 weeks');
select tests.ok(jsonb_array_length(public.get_health_trends('month') -> 'buckets') = 12, '12 months');
select tests.ok((select sum((b ->> 'food_days')::int) from jsonb_array_elements(public.get_health_trends('month') -> 'buckets') b) = 3,
  'year view counts every logged day once');
select tests.ok((select count(*) from jsonb_array_elements(public.get_health_trends('month') -> 'buckets') b
                  where b ->> 'kcal' is null) >= 9, 'months with no logs are null');
select tests.ok((public.get_health_trends('year') -> 'buckets' -> 0 ->> 'start')::date
                 = date_trunc('year', (select v::date from tr where k = 'today') - 40)::date, 'all-years view starts at the first log');

-- ------------------------------------------------------------ hours
insert into tr select 'hours', public.get_health_trends('hour', null, (select v::date from tr where k = 'today') - 1)::text;
select tests.ok(jsonb_array_length((select v::jsonb from tr where k = 'hours') -> 'hours') = 24, 'day view has 24 hours');
select tests.ok(((select v::jsonb from tr where k = 'hours') -> 'hours' -> 12 ->> 'kcal')::int = 1500, 'lunch lands at 12:00 local time');
select tests.ok(((select v::jsonb from tr where k = 'hours') -> 'hours' -> 3 ->> 'kcal') is null, 'empty hours are null');

select tests.throws($$select public.get_health_trends('decade')$$, 'unknown range refused', 'Unknown range');

-- ------------------------------------------------------------ privacy
select tests.act_as('t2@test');
select tests.ok(not (public.get_health_trends('day', tests.user_id('t1@test')) ->> 'visible')::boolean,
  'partner sees nothing until shared');
select tests.ok(not (public.get_health_trends('day', tests.user_id('t1@test'))::text like '%1500%'), 'no numbers leak');
select tests.act_as('t1@test');
select null from public.set_my_health_sharing(true, false, false, false);
select tests.act_as('t2@test');
select tests.ok((select (b ->> 'kcal')::int = 1500 and b ->> 'weight_kg' is null
                   from jsonb_array_elements(public.get_health_trends('day', tests.user_id('t1@test')) -> 'buckets') b
                  where (b ->> 'start')::date = (select v::date from tr where k = 'today') - 1),
  'shared summary shows calories but not weight');
select tests.ok(public.get_health_trends('day', tests.user_id('t1@test')) -> 'days' -> 5 ->> 'weight_kg' is null,
  'weight stays private in the daily rows too');
select tests.act_as('b1@test');
select tests.throws(format($$select public.get_health_trends('day', %L)$$, tests.user_id('t1@test')),
  'another couple cannot read trends', 'own couple');
select tests.act_as(null);
select tests.throws($$select public.get_health_trends('day')$$, 'anon refused', 'permission denied');
reset role; select tests.clear_claims();
