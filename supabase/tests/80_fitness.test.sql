-- Baobao Fit: level curve, EXP from real logs (idempotent), challenges,
-- breaks and welcome back, streaks, rest days, rewards, custom challenges,
-- ascension and privacy. Uses a fresh couple F (f1, f2) in Singapore and
-- f3 who has no couple.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
insert into auth.users (email) values ('f1@test'), ('f2@test'), ('f3@test') on conflict do nothing;
create temporary table fx (k text primary key, v text);
grant all on fx to authenticated;

-- ------------------------------------------------------------ level curve
select tests.ok(public.fitness_exp_for_level(1) = 0 and public.fitness_exp_for_level(2) = 43
                and public.fitness_exp_for_level(3) = 89 and public.fitness_exp_for_level(300) = 146510,
  'level curve: L→L+1 needs 40 + 3·L EXP; level 300 needs 146,510');
select tests.ok(public.fitness_level_for(0) = 1 and public.fitness_level_for(-50) = 1 and public.fitness_level_for(42) = 1
                and public.fitness_level_for(43) = 2 and public.fitness_level_for(10000000) = 300,
  'level_for: boundaries, negatives and the cap at 300');
select tests.ok(not exists (select 1 from generate_series(2, 300) l
                             where public.fitness_level_for(public.fitness_exp_for_level(l)) <> l
                                or public.fitness_level_for(public.fitness_exp_for_level(l) - 1) <> l - 1),
  'level_for is exact at every boundary from 2 to 300');

-- ------------------------------------------------------------ forms come from level AND consistency
select tests.ok(public._fitness_form(1, 0) = 'normal' and public._fitness_form(20, 7) = 'normal'
                and public._fitness_form(20, 8) = 'fit' and public._fitness_form(200, 19) = 'strong'
                and public._fitness_form(300, 30) = 'legendary' and public._fitness_form(300, 0) = 'normal',
  'forms need both level and active days (never weight)');

-- ------------------------------------------------------------ breaks and streaks (pure helpers)
-- 2026-01-01 is a Thursday; 2026-01-03/04 are Saturday/Sunday.
select tests.ok(public._fitness_inactive_run('2026-01-10', '{2026-01-01}', '{}', '{}', '2025-12-01') = 8,
  'inactive run counts unplanned days since the last activity');
select tests.ok(public._fitness_inactive_run('2026-01-10', '{2026-01-01}', '{0,6}', '{}', '2025-12-01') = 6
                and public._fitness_inactive_run('2026-01-10', '{2026-01-01}', '{0,6}', '{2026-01-05}', '2025-12-01') = 5,
  'weekly and one-off rest days are not inactive');
select tests.ok(public._fitness_streak('2026-01-05', '{2026-01-01,2026-01-02,2026-01-03,2026-01-05}', '{}', '{2026-01-04}', '2025-12-01') = 4
                and public._fitness_streak('2026-01-05', '{2026-01-01,2026-01-02,2026-01-03,2026-01-05}', '{}', '{}', '2025-12-01') = 1,
  'a planned rest day keeps a streak going without counting');

-- ------------------------------------------------------------ access
select tests.act_as(null);
select tests.throws($$select public.get_my_fitness()$$, 'anon cannot read a companion');
select tests.act_as('f3@test');
select tests.throws($$select public.get_my_fitness()$$, 'no couple: no companion', 'couple');

select tests.act_as('f1@test');
select null from public.create_couple('Fit', 'Asia/Singapore', 'Fay');
insert into fx select 'invite', token from public.create_couple_invite(72);
insert into fx select 'today', public.couple_today(public.current_couple_id())::text;
select tests.act_as('f2@test');
select null from public.accept_couple_invite((select v from fx where k = 'invite'), 'Fin');

select tests.act_as('f1@test');
select tests.throws($$insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
                      values (auth.uid(), current_date, 'cheat', 99999, 'cheat')$$, 'no direct EXP writes', 'permission');
select tests.throws($$select * from public.fitness_exp_ledger$$, 'no direct ledger reads', 'permission');
select tests.throws($$update public.fitness_companions set ascensions = 9$$, 'no direct companion writes', 'permission');
select tests.throws($$select public._fitness_sync(auth.uid())$$, 'internal sync is not callable', 'permission');
select tests.ok((select count(*) from public.fitness_rules) > 0, 'rules are readable (shown on the page)');

-- ------------------------------------------------------------ a fresh companion
insert into fx select 'f1', public.get_my_fitness()::text;
select tests.ok((select (v::jsonb ->> 'level')::int = 1 and (v::jsonb ->> 'total_exp')::int = 0
                        and v::jsonb -> 'form' ->> 'key' = 'normal' and v::jsonb -> 'next_form' ->> 'key' = 'fit'
                   from fx where k = 'f1'),
  'a new companion starts at level 1, Normal, with Fit next');
select tests.ok((select jsonb_array_length(v::jsonb -> 'challenges') = 3 from fx where k = 'f1'),
  'three challenges today (easy, medium, hard)');
select tests.ok((select array_agg(i ->> 'key' order by i ->> 'key') = '{bg_park,style_classic,style_cosy,style_slim}'
                   from fx, jsonb_array_elements(v::jsonb -> 'inventory') i where k = 'f1' and (i ->> 'owned')::boolean),
  'starter items: the park and three styles (styles are chosen, never assigned)');

-- ------------------------------------------------------------ EXP from logs
select null from public.add_my_exercise('Squats', 20);
reset role;
insert into fx select 'squat', id::text from public.exercises where user_id = tests.user_id('f1@test') and slug = 'squat';
select tests.act_as('f1@test');
select null from public.log_my_exercise((select v::uuid from fx where k = 'squat'), 30, 'fx-squat-1');
insert into fx select 'f1b', public.get_my_fitness()::text;
-- 15 (active day) + 3 (30 reps) + 15 (easy challenge: 10 reps of squats)
select tests.ok((select (v::jsonb ->> 'total_exp')::int = 33 from fx where k = 'f1b'),
  '30 squats: 15 active + 3 reps + 15 challenge = 33 EXP');
select tests.ok((select (c ->> 'done')::boolean and (c ->> 'progress')::numeric = 30
                   from fx, jsonb_array_elements(v::jsonb -> 'challenges') c where k = 'f1b' and (c ->> 'slot')::int = 1),
  'the easy challenge is done, with progress from the log');

select null from public.get_my_fitness();
select null from public.get_my_fitness();
reset role;
select tests.ok((select sum(amount) = 33 and count(*) = 2 from public.fitness_exp_ledger where user_id = tests.user_id('f1@test')),
  'syncing again awards nothing twice');

select tests.act_as('f1@test');
select null from public.log_my_activity('Plank', 'seconds', 40, 'fx-plank');
insert into fx select 'f1c', public.get_my_fitness()::text;
select tests.ok((select (v::jsonb ->> 'total_exp')::int = 58 and (v::jsonb ->> 'level')::int = 2
                        and (v::jsonb -> 'level_up' ->> 'from')::int = 1 and (v::jsonb -> 'level_up' ->> 'to')::int = 2
                   from fx where k = 'f1c'),
  'a 40 s plank completes the medium challenge (+25): level 2 with a level-up to show');
select null from public.ack_fitness_level();
select tests.ok(public.get_my_fitness() -> 'level_up' = 'null'::jsonb, 'the level-up shows once');

-- A voided log takes its EXP back.
reset role;
update public.exercise_logs set voided_at = now() where user_id = tests.user_id('f1@test') and exercise_id = (select v::uuid from fx where k = 'squat');
select tests.act_as('f1@test');
select tests.ok((public.get_my_fitness() ->> 'total_exp')::int = 40, 'voiding the squats removes their EXP and the challenge (15 + 25)');
reset role;
update public.exercise_logs set voided_at = null where user_id = tests.user_id('f1@test') and exercise_id = (select v::uuid from fx where k = 'squat');
select tests.act_as('f1@test');
select tests.ok((public.get_my_fitness() ->> 'total_exp')::int = 58, 'restoring it brings the EXP back, once');

-- ------------------------------------------------------------ streaks
reset role;
select null from (select count(public._record_activity(tests.user_id('f1@test'), 'walk', 'minutes', 10, 'web', 'fx-walk-' || d, (select v::date from fx where k = 'today') - d))
  from generate_series(1, 7) d) x;
select tests.act_as('f1@test');
insert into fx select 'f1d', public.get_my_fitness()::text;
select tests.ok((select (v::jsonb ->> 'streak')::int = 8 from fx where k = 'f1d'), 'eight active days in a row');
reset role;
select tests.ok(exists (select 1 from public.fitness_exp_ledger where user_id = tests.user_id('f1@test')
                           and source_key = 'streak:' || ((select v::date from fx where k = 'today') - 1) and amount = 25),
  'a 7-day streak earns its bonus');
select tests.ok(not exists (select 1 from public.fitness_exp_ledger where user_id = tests.user_id('f1@test')
                               and (source_key like 'decay:%' or source_key like 'back:%')),
  'no dips or welcome-back for someone who had never started');

-- ------------------------------------------------------------ breaks: a gentle dip, never a lost level
-- f2: one big day 20 days ago (15 + 30 min + 30 steps-cap = 75 EXP, level 2),
-- then nothing. The dip starts after 3 days and stops at level 2's floor (43).
select tests.act_as('f2@test');
select null from public.get_my_fitness();
reset role;
update public.fitness_companions set started_on = (select v::date from fx where k = 'today') - 30, synced_through = null
 where user_id = tests.user_id('f2@test');
select null from public._record_activity(tests.user_id('f2@test'), 'walk', 'minutes', 30, 'web', 'fx-f2-walk', (select v::date from fx where k = 'today') - 20);
select null from public._record_activity(tests.user_id('f2@test'), 'steps', 'steps', 15000, 'web', 'fx-f2-steps', (select v::date from fx where k = 'today') - 20);
select tests.act_as('f2@test');
insert into fx select 'f2', public.get_my_fitness()::text;
select tests.ok((select (v::jsonb ->> 'total_exp')::int = 43 and (v::jsonb ->> 'level')::int = 2 from fx where k = 'f2'),
  'a long break dips EXP but never below the current level');
select tests.ok((select (v::jsonb ->> 'inactive_days')::int = 19 and (v::jsonb ->> 'streak')::int = 0 from fx where k = 'f2'),
  'the page knows how long the break is');
reset role;
select tests.ok((select min(amount) >= -5 and sum(amount) = -32 and min(day) = (select v::date from fx where k = 'today') - 16
                   from public.fitness_exp_ledger where user_id = tests.user_id('f2@test') and source_key like 'decay:%'),
  'the dip starts after the 3-day grace and is small (5 a day, far less than an active day)');

select tests.act_as('f2@test');
select null from public.log_my_activity('walk', 'minutes', 20, 'fx-f2-back');
select null from public.get_my_fitness();
reset role;
select tests.ok(exists (select 1 from public.fitness_exp_ledger where user_id = tests.user_id('f2@test')
                           and source_key = 'back:' || (select v from fx where k = 'today') and amount = 20),
  'coming back earns a welcome-back bonus');

-- A late log fills a gap: that day's dip (and the grace days after it) go.
-- (Late logs normally count for a week; reset the sync to reach day -14.)
select tests.ok(exists (select 1 from public.fitness_exp_ledger where user_id = tests.user_id('f2@test')
                           and source_key = 'decay:' || ((select v::date from fx where k = 'today') - 14)),
  'day -14 had a dip');
update public.fitness_companions set synced_through = null where user_id = tests.user_id('f2@test');
select null from public._record_activity(tests.user_id('f2@test'), 'walk', 'minutes', 15, 'web', 'fx-f2-late', (select v::date from fx where k = 'today') - 14);
select tests.act_as('f2@test');
select null from public.get_my_fitness();
reset role;
select tests.ok(not exists (select 1 from public.fitness_exp_ledger where user_id = tests.user_id('f2@test')
                               and source_key in ('decay:' || ((select v::date from fx where k = 'today') - 14),
                                                  'decay:' || ((select v::date from fx where k = 'today') - 13))),
  'a late log removes that day''s dip and restarts the grace period');

-- ------------------------------------------------------------ rest days
select tests.act_as('f1@test');
select tests.throws($$select public.set_fitness_rest_weekdays('{0,1,2,3}')$$, 'at most 3 weekly rest days', 'up to 3');
select tests.throws($$select public.set_fitness_rest_weekdays('{7}')$$, 'weekday must be 0–6', 'weekday');
select tests.ok(public.set_fitness_rest_weekdays('{3,0,0}') = '[0, 3]'::jsonb, 'weekly rest days are saved, sorted, once');
select tests.throws(format('select public.add_fitness_rest_day(%L)', (select v::date - 1 from fx where k = 'today')),
  'rest days are planned, not backdated', 'from today');
select null from public.add_fitness_rest_day((select v::date from fx where k = 'today'));
select tests.ok((public.get_my_fitness() ->> 'rest_today')::boolean, 'today can be a rest day');
select null from (select count(public.add_fitness_rest_day((select v::date from fx where k = 'today') + d)) from generate_series(1, 5) d) x;
select tests.throws(format('select public.add_fitness_rest_day(%L)', (select v::date + 6 from fx where k = 'today')),
  'at most 6 extra rest days in a month', 'plenty');
select null from public.remove_fitness_rest_day((select v::date from fx where k = 'today') + 5);
select null from public.remove_fitness_rest_day((select v::date from fx where k = 'today'));
select tests.ok(jsonb_array_length(public.get_my_fitness() -> 'rest_days') = 5, 'future rest days can be removed; today''s stays');

-- ------------------------------------------------------------ wardrobe
select tests.throws($$select public.equip_fitness_item('head', 'crown')$$, 'locked items cannot be worn (crown: level 250)', 'Unlock');
select tests.throws($$select public.equip_fitness_item('head', 'bg_park')$$, 'items go in their own slot', 'go there');
select tests.throws($$select public.equip_fitness_item('tail', null)$$, 'unknown slot', 'slot');
select tests.ok(public.equip_fitness_item('style', 'style_cosy') ->> 'style' = 'style_cosy', 'a chosen style is worn');
select tests.ok(public.equip_fitness_item('style', null) ->> 'style' = 'style_classic', 'clearing the style goes back to classic');
reset role;
insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
values (tests.user_id('f1@test'), (select v::date from fx where k = 'today'), 'test:bonus', 200, 'Test bonus');
select tests.act_as('f1@test');
select tests.ok((public.get_my_fitness() ->> 'level')::int >= 5, 'enough EXP for level 5');
select tests.ok(public.equip_fitness_item('head', 'headband') ->> 'head' = 'headband', 'the level 5 sweatband unlocks and can be worn');
select tests.ok(not (public.equip_fitness_item('head', null) ? 'head'), 'an accessory can be taken off');

-- ------------------------------------------------------------ custom challenges
select tests.ok(public.add_custom_challenge('Push-ups!', 'Push-ups', 'reps', 20) ->> 'activity' = 'pushup',
  'a custom challenge matches logs by the activity name');
select tests.throws($$select public.add_custom_challenge('Too much', 'squats', 'reps', 5000)$$, 'targets have limits', 'range');
select tests.throws($$select public.add_custom_challenge('Odd', 'squats', 'laps', 5)$$, 'known kinds only', 'Choose');
select tests.throws($$select public.add_custom_challenge('', '!!!', 'reps', 5)$$, 'needs a name', 'Name');
select null from (select count(public.add_custom_challenge('C' || n, 'squats', 'reps', 10 + n)) from generate_series(2, 5) n) x;
select tests.throws($$select public.add_custom_challenge('Sixth', 'squats', 'reps', 10)$$, 'at most 5 active', '5 custom');
select null from public.log_my_activity('pushups', 'reps', 20, 'fx-pu');
select tests.ok((select (c ->> 'done')::boolean from jsonb_array_elements(public.get_my_fitness() -> 'custom_challenges') c
                  where c ->> 'activity' = 'pushup'),
  'logging 20 push-ups completes the custom challenge');
reset role;
select tests.ok((select count(*) = 1 and sum(amount) = 15 from public.fitness_exp_ledger
                  where user_id = tests.user_id('f1@test') and source_key like 'custom:%'
                    and source_key like '%' || (select v from fx where k = 'today')
                    and source_key in (select 'custom:' || id || ':' || (select v from fx where k = 'today')
                                         from public.custom_challenges where activity = 'pushup')),
  'it pays 15 EXP once');
select tests.act_as('f1@test');
select null from public.archive_custom_challenge((select (c ->> 'id')::uuid from jsonb_array_elements(public.get_my_fitness() -> 'custom_challenges') c
                                                   where c ->> 'title' = 'C5'));
select tests.ok(jsonb_array_length(public.get_my_fitness() -> 'custom_challenges') = 4, 'archived challenges leave the list');
insert into fx select 'c4', c ->> 'id' from jsonb_array_elements(public.get_my_fitness() -> 'custom_challenges') c where c ->> 'title' = 'C4';
select tests.act_as('f2@test');
select tests.ok(jsonb_array_length(public.get_my_fitness() -> 'custom_challenges') = 0, 'custom challenges are per person');
select tests.throws($$select * from public.custom_challenges$$, 'no direct reads of challenges', 'permission');
select null from public.archive_custom_challenge((select v::uuid from fx where k = 'c4'));
select tests.act_as('f1@test');
select tests.ok(jsonb_array_length(public.get_my_fitness() -> 'custom_challenges') = 4, 'a partner cannot archive your challenge');
select tests.act_as('f2@test');

-- ------------------------------------------------------------ the couple view
insert into fx select 'couple', public.get_couple_fitness()::text;
select tests.ok((select jsonb_array_length(v::jsonb -> 'members') = 2
                        and (v::jsonb -> 'members' -> 0 ->> 'is_me')::boolean
                        and (v::jsonb -> 'members' -> 1 ->> 'level')::int >= 5
                        and not (v::jsonb -> 'members' -> 1 ? 'challenges')
                        and not (v::jsonb -> 'members' -> 1 ? 'inactive_days')
                        and not (v::jsonb -> 'members' -> 1 ? 'recent')
                   from fx where k = 'couple'),
  'partners see each other''s level, form and outfit, not their logs or breaks');
select tests.act_as('f3@test');
select tests.throws($$select public.get_couple_fitness()$$, 'outsiders see nothing', 'couple');

-- ------------------------------------------------------------ ascension
select tests.act_as('f1@test');
select tests.throws($$select public.ascend_fitness('ASCEND')$$, 'ascension needs level 300', '300');
reset role;
insert into public.fitness_exp_ledger (user_id, day, source_key, amount, reason)
values (tests.user_id('f1@test'), (select v::date from fx where k = 'today'), 'test:max', 146510, 'Test max');
select tests.act_as('f1@test');
select tests.ok((public.get_my_fitness() ->> 'can_ascend')::boolean, 'level 300 can ascend');
select tests.throws($$select public.ascend_fitness('yes')$$, 'ascension must be typed out', 'ASCEND');
insert into fx select 'asc', public.ascend_fitness('ASCEND')::text;
select tests.ok((select (v::jsonb ->> 'level')::int = 1 and (v::jsonb ->> 'total_exp')::int = 0 and (v::jsonb ->> 'ascensions')::int = 1
                   from fx where k = 'asc'),
  'ascending starts again at level 1 with a star');
select tests.ok((select bool_and((i ->> 'owned')::boolean) from fx, jsonb_array_elements(v::jsonb -> 'inventory') i
                  where k = 'asc' and i ->> 'key' in ('halo', 'bg_stars', 'headband', 'medal')),
  'ascending unlocks the halo and stars and keeps every reward');
select tests.ok((public.get_my_fitness() ->> 'total_exp')::int = 0, 'ascension is not undone by the next sync');

-- ------------------------------------------------------------ deleting health data clears the companion
select tests.act_as('f2@test');
select null from public.delete_my_health_data('DELETE');
reset role;
select tests.ok(not exists (select 1 from public.fitness_companions where user_id = tests.user_id('f2@test'))
                and not exists (select 1 from public.fitness_exp_ledger where user_id = tests.user_id('f2@test')),
  'deleting health data deletes the companion and its EXP');
select tests.ok(exists (select 1 from public.fitness_companions where user_id = tests.user_id('f1@test')),
  'and leaves the partner''s companion alone');
