-- Health profiles, targets, food/weight/water/activity, privacy and sharing.
-- Runs after the earlier files (couples A and B exist; A is in Singapore).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();

-- ------------------------------------------------------------ the formula
select tests.ok((public.calc_nutrition_targets('female', 30, 165, 60, 'moderate', 'maintain') ->> 'bmr')::int = 1320,
  'Mifflin-St Jeor BMR (female 30y 165cm 60kg) = 1320');
select tests.ok((public.calc_nutrition_targets('female', 30, 165, 60, 'moderate', 'maintain') ->> 'calories')::int = 2050,
  'maintenance = BMR x 1.55, rounded to 10 kcal');
select tests.ok((public.calc_nutrition_targets('female', 30, 165, 60, 'moderate', 'maintain') ->> 'protein_g')::int = 72,
  'maintain protein 1.2 g/kg');
select tests.ok((public.calc_nutrition_targets('male', 35, 180, 100, 'light', 'lose', 'steady') ->> 'calories')::int = 2190,
  'steady loss = TDEE - 500');
select tests.ok((public.calc_nutrition_targets('male', 35, 180, 100, 'light', 'lose', 'steady') ->> 'protein_g')::int = 140,
  'protein uses the BMI-27 weight above BMI 30');
select tests.ok((public.calc_nutrition_targets('female', 60, 150, 50, 'sedentary', 'lose', 'steady') ->> 'calories')::int
                 >= 1170, 'deficit never pushes the target below the safe minimum or maintenance');
select tests.ok((public.calc_nutrition_targets('female', 30, 165, 60, 'moderate', 'lose', 'steady') ->> 'calories')::int
                 >= round(0.8 * 1320.25 * 1.55), 'deficit is at most 20% of TDEE');
select tests.ok(public.calc_nutrition_targets('female', 16, 165, 60, 'moderate', 'maintain') ->> 'status' = 'under_18',
  'no calorie target for under-18s');
select tests.ok(public.calc_nutrition_targets('female', null, 165, null, 'moderate', 'maintain') ->> 'status' = 'incomplete',
  'missing data reported, not guessed');
select tests.ok((public.calc_nutrition_targets('male', 35, 180, 80, 'active', 'maintain', 'gentle', true) -> 'details' ->> 'activity_factor')::numeric = 1.2,
  'counting logged exercise uses the sitting factor (no double counting)');
select tests.ok((public.calc_nutrition_targets('male', 35, 180, 80, 'moderate', 'lose', 'gentle', false, 90) -> 'details' ->> 'goal_adjustment')::int = 0,
  'a target weight above current weight applies no deficit');

-- ------------------------------------------------------------ profile + targets
select tests.act_as('a1@test');
select tests.ok(public.get_my_health() -> 'profile' = 'null'::jsonb, 'no profile until saved');
select tests.throws($$select public.save_my_health_profile('{"height_cm": 20}')$$, 'height range checked', 'between');
select tests.throws($$select public.save_my_health_profile('{"birth_date": "2999-01-01"}')$$, 'future birth date refused', 'date of birth');
select tests.throws($$select public.save_my_health_profile('{"goal": "starve"}')$$, 'unknown goal refused', 'Unknown goal');

select tests.ok((public.save_my_health_profile(jsonb_build_object(
    'birth_date', (public.couple_today(public.current_couple_id()) - interval '30 years 2 days')::date,
    'sex', 'female', 'height_cm', 165, 'weight_kg', 60, 'activity_level', 'moderate', 'goal', 'maintain',
    'diet', jsonb_build_array('Vegetarian', 'vegetarian', ' '), 'allergies', jsonb_build_array('Peanuts')))
  -> 'target' ->> 'calories')::int = 2050, 'saving a complete profile stores the calculated target');
select tests.ok((select diet = '{vegetarian}' from public.health_profiles where user_id = auth.uid()),
  'diet labels trimmed, lower-cased and de-duplicated');
select tests.ok(public.get_my_health() -> 'target' ->> 'source' = 'calculated', 'target source is calculated');

select tests.throws($$select public.set_my_targets('{"calories": 900}')$$, 'manual target under 1200 refused', '1,200');
select tests.ok((public.set_my_targets('{"calories": 1900, "protein_g": 110}') -> 'target' ->> 'calories')::int = 1900,
  'manual override saved');
select null from public.log_my_weight(59);
select tests.ok((public.get_my_health() -> 'target' ->> 'calories')::int = 1900,
  'a new weight does not overwrite manual targets');
select tests.ok((public.use_calculated_targets() -> 'target' ->> 'source') = 'calculated', 'back to calculated targets');
select tests.throws($$select public.log_my_weight(10)$$, 'weight range checked', 'between 25 and 400');
select tests.throws($$select public.log_my_weight(60, current_date + 5)$$, 'future weights refused', 'past year');

-- Target history: yesterday keeps yesterday's target.
reset role; select tests.clear_claims();
insert into public.nutrition_targets (user_id, effective_from, calories, source)
values (tests.user_id('a1@test'), public.couple_today(public._user_couple(tests.user_id('a1@test'))) - 10, 1700, 'manual');
select tests.ok((public._target_on(tests.user_id('a1@test'),
                  public.couple_today(public._user_couple(tests.user_id('a1@test'))) - 5) ->> 'calories')::int = 1700,
  'past days use the target that applied then');

-- ------------------------------------------------------------ food
select tests.act_as('a1@test');
select tests.throws($$select public.log_my_food('lunch', '[]', null, 'k1')$$, 'empty meal refused', 'at least one');
select tests.throws($$select public.log_my_food('lunch', '[{"name": "Rice"}]', null, 'k1')$$, 'calories required', 'needs calories');
select tests.throws($$select public.log_my_food('lunch', '[{"name": "Rice", "calories": -5}]', null, 'k1')$$, 'negative calories refused', 'between');
select tests.throws($$select public.log_my_food('brunch', '[{"name": "Rice", "calories": 5}]', null, 'k1')$$, 'unknown meal refused', 'Unknown meal');

select tests.ok((public.log_my_food('lunch', '[{"name": "Chicken rice", "calories": 600, "protein_g": 30},
                                               {"name": "Iced tea", "calories": 90.4}]', 'hawker', 'meal-1')
                 ->> 'calories')::int = 690, 'meal total is summed by the server');
select tests.ok((public.log_my_food('lunch', '[{"name": "Chicken rice", "calories": 600}]', null, 'meal-1')
                 ->> 'duplicate')::boolean, 'same request id does not log twice');
select tests.ok((public.get_health_day() -> 'members' -> 0 -> 'consumed' ->> 'calories')::int = 690, 'day total');
select tests.ok((public.get_health_day() -> 'members' -> 0 -> 'consumed' ->> 'protein_unknown')::int = 1,
  'unknown protein is counted as unknown, not zero');
select tests.ok((public.get_health_day() -> 'members' -> 0 -> 'remaining_kcal')::numeric
                 = (public.get_health_day() -> 'members' -> 0 -> 'target' ->> 'calories')::numeric - 690,
  'remaining = target - eaten (exercise not added unless chosen)');

select tests.ok((public.update_my_food_entry((select id from public.food_entries where idempotency_key like '%meal-1'),
                 'dinner', '[{"name": "Chicken rice", "calories": 550}]', null) ->> 'calories')::int = 550,
  'entries can be edited');
select null from public.delete_my_food_entry((select id from public.food_entries where idempotency_key like '%meal-1'));
select tests.ok(public.get_health_day() -> 'members' -> 0 -> 'consumed' = 'null'::jsonb,
  'a day with nothing logged is missing (null), not zero');

select null from public.log_my_food('breakfast', '[{"name": "Kaya toast", "calories": 300, "protein_g": 8}]', null, 'meal-2');
select null from public.add_my_water(250, 'w1');
select null from public.add_my_water(250, 'w1');
select tests.ok((public.get_health_day() -> 'members' -> 0 ->> 'water_ml')::int = 250, 'water de-duplicated');

-- ------------------------------------------------------------ activity / burned
select null from public.log_my_activity('Plank', 'seconds', 120, 'p1');
select tests.ok((public.get_health_day() -> 'members' -> 0 ->> 'burned_kcal')::numeric > 0,
  'calories burned computed on the server from activity');
select tests.throws($$select public.log_my_activity('walk', 'minutes', 5000, 'p2')$$, 'activity range checked', 'out of range');

-- ------------------------------------------------------------ privacy
select tests.act_as('a2@test');
select tests.ok((select count(*) from public.food_entries) = 0, 'partner cannot read food rows directly');
select tests.ok((select count(*) from public.health_profiles) = 0, 'partner cannot read the profile directly');
select tests.ok(public.get_health_day() -> 'members' -> 1 -> 'consumed' = 'null'::jsonb
            and public.get_health_day() -> 'members' -> 1 -> 'entries' = 'null'::jsonb
            and public.get_health_day() -> 'members' -> 1 -> 'weight_kg' = 'null'::jsonb,
  'private by default: partner sees no totals, meals or weight');

select tests.act_as('a1@test');
select null from public.set_my_health_sharing(true, false, false, false);
select tests.act_as('a2@test');
select tests.ok((public.get_health_day() -> 'members' -> 1 -> 'consumed' ->> 'calories')::int = 300,
  'summary sharing shows totals');
select tests.ok(public.get_health_day() -> 'members' -> 1 -> 'entries' = 'null'::jsonb,
  'summary sharing still hides the meals');
select tests.act_as('a1@test');
select null from public.set_my_health_sharing(true, true, true, true);
select tests.act_as('a2@test');
select tests.ok(jsonb_array_length(public.get_health_day() -> 'members' -> 1 -> 'entries') = 1,
  'food sharing shows the meals');

-- A partner cannot edit or delete someone else's meal.
reset role; select tests.clear_claims();
create temporary table h_ids as
  select id from public.food_entries where user_id = tests.user_id('a1@test') and deleted_at is null limit 1;
grant select on h_ids to authenticated;
select tests.act_as('a2@test');
select tests.throws(format($$select public.update_my_food_entry(%L, null, '[{"name":"x","calories":1}]', null)$$,
  (select id from h_ids)), 'partner cannot edit my meal', 'not yours');
select null from public.delete_my_food_entry((select id from h_ids));
reset role; select tests.clear_claims();
select tests.ok((select deleted_at is null from public.food_entries where id = (select id from h_ids)),
  'partner delete is ignored');

-- Another couple sees nothing.
select tests.act_as('b1@test');
select tests.ok(not (public.get_health_day()::text like '%Kaya%'), 'other couple never sees our meals');
select tests.ok((select count(*) from public.weight_logs) = 0, 'other couple cannot read weights');

-- Writes are only through functions.
select tests.throws($$insert into public.food_entries (user_id, couple_id, log_date, eaten_at, meal, source, idempotency_key)
                     values (auth.uid(), public.current_couple_id(), current_date, now(), 'lunch', 'web', 'x')$$,
                    'tables are not directly writable', 'permission denied');
select tests.act_as(null);
select tests.throws($$select public.get_health_day()$$, 'anon cannot read health', 'permission denied');

-- ------------------------------------------------------------ deletion
select tests.act_as('a2@test');
select null from public.save_my_health_profile('{"sex": "male"}');
select tests.throws($$select public.delete_my_health_data('yes')$$, 'deletion needs typed confirmation', 'DELETE');
select null from public.delete_my_health_data('DELETE');
select tests.ok(public.get_my_health() -> 'profile' = 'null'::jsonb, 'profile deleted on request');
reset role; select tests.clear_claims();
