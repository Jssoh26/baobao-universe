-- Couple challenges (invite → accept → progress from logs → complete /
-- expire), EXP paid once to each partner, achievements, events (EXP
-- multiplier and featured challenge), privacy of the hub.
-- Couple K (k1, k2) in Singapore; k3 alone in their own space.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
insert into auth.users (email) values ('k1@test'), ('k2@test'), ('k3@test') on conflict do nothing;
create temporary table kx (k text primary key, v text);
grant all on kx to authenticated;

select tests.act_as('k3@test');
select null from public.create_couple('Kit alone', 'Asia/Singapore', 'Kit');
select tests.throws($$select public.create_couple_challenge('Walk', 'minutes', 'walk', 'together', 60, 3)$$,
  'couple challenges need two people', 'partner first');

select tests.act_as('k1@test');
select null from public.create_couple('Kites', 'Asia/Singapore', 'Kai');
insert into kx select 'invite', token from public.create_couple_invite(72);
insert into kx select 'today', public.couple_today(public.current_couple_id())::text;
select tests.act_as('k2@test');
select null from public.accept_couple_invite((select v from kx where k = 'invite'), 'Kim');

select tests.act_as(null);
select tests.throws($$select public.get_couple_hub()$$, 'anon has no hub');

-- ------------------------------------------------------------ validation
select tests.act_as('k1@test');
select tests.throws($$select public.create_couple_challenge('x', 'laps', 'walk', 'together', 5, 3)$$, 'known kinds only', 'Choose reps');
select tests.throws($$select public.create_couple_challenge('x', 'minutes', 'walk', 'both', 5, 3)$$, 'known modes only', 'together');
select tests.throws($$select public.create_couple_challenge('x', 'minutes', 'walk', 'together', 5, 31)$$, 'at most 30 days', '1 to 30');
select tests.throws($$select public.create_couple_challenge('x', 'active_days', null, 'each', 5, 3)$$, 'active days cannot exceed the length', 'range');
select tests.throws($$select public.create_couple_challenge('x', 'minutes', '!!', 'together', 5, 3)$$, 'needs a real activity name', 'Name');
select tests.throws($$select * from public.couple_challenges$$, 'no direct table reads', 'permission');
select tests.throws($$insert into public.achievement_unlocks (couple_id, user_id, achievement) values (public.current_couple_id(), auth.uid(), 'level_100')$$,
  'no self-awarded achievements', 'permission');

-- ------------------------------------------------------------ together: invite, accept, progress, complete
insert into kx select 'walk', public.create_couple_challenge('Walk an hour together', 'minutes', 'Walking', 'together', 60, 3)::text;
select tests.ok((select v::jsonb ->> 'status' = 'invited' and (v::jsonb ->> 'mine')::boolean and not (v::jsonb ->> 'can_respond')::boolean
                        and v::jsonb ->> 'activity' = 'walking'
                   from kx where k = 'walk'), 'a proposal starts as an invitation');
select tests.throws(format('select public.respond_couple_challenge(%L, true)', (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'you cannot accept your own proposal', 'partner answers');

select tests.act_as('k3@test');
select tests.throws(format('select public.respond_couple_challenge(%L, true)', (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'another couple cannot touch it', 'not found');

select tests.act_as('k2@test');
select tests.ok((select (c ->> 'can_respond')::boolean from jsonb_array_elements(public.get_couple_hub() -> 'challenges') c
                  where c ->> 'id' = (select v::jsonb ->> 'id' from kx where k = 'walk')), 'the partner sees it and can answer');
insert into kx select 'walk2', public.respond_couple_challenge((select (v::jsonb ->> 'id')::uuid from kx where k = 'walk'), true)::text;
select tests.ok((select v::jsonb ->> 'status' = 'active' and v::jsonb ->> 'starts_on' = (select v from kx where k = 'today')
                        and (v::jsonb ->> 'ends_on')::date = (select v::date + 2 from kx where k = 'today')
                        and (v::jsonb ->> 'days_left')::int = 3
                   from kx where k = 'walk2'), 'accepting starts it today for 3 days');
select tests.throws(format('select public.respond_couple_challenge(%L, false)', (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'it can only be answered once', 'already answered');

-- The activity is matched by name ("walking" logs).
select null from public.log_my_activity('walking', 'minutes', 20, 'kx-k2-walk-1');
select tests.act_as('k1@test');
select null from public.log_my_activity('walking', 'minutes', 30, 'kx-k1-walk-1');
select null from public.log_my_activity('running', 'minutes', 30, 'kx-k1-run-1');
insert into kx select 'hub1', public.get_couple_hub()::text;
select tests.ok((select c ->> 'status' = 'active'
                        and (c -> 'progress' -> 0 ->> 'value')::numeric = 30 and (c -> 'progress' -> 0 ->> 'is_me')::boolean
                        and (c -> 'progress' -> 1 ->> 'value')::numeric = 20
                   from kx, jsonb_array_elements(v::jsonb -> 'challenges') c
                  where k = 'hub1' and c ->> 'id' = (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'progress comes from each partner''s logs of that activity (50 of 60)');

select tests.act_as('k2@test');
select null from public.log_my_activity('walking', 'minutes', 15, 'kx-k2-walk-2');
select tests.ok((select c ->> 'status' = 'completed' and c ->> 'completed_on' = (select v from kx where k = 'today')
                   from jsonb_array_elements(public.get_couple_hub() -> 'challenges') c
                  where c ->> 'id' = (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'reaching 60 together completes it');

select null from public.get_my_fitness();
select null from public.get_my_fitness();
select tests.act_as('k1@test');
select null from public.get_my_fitness();
reset role;
select tests.ok((select count(*) = 2 and sum(amount) = 100 from public.fitness_exp_ledger
                  where source_key = 'couple:' || (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'each partner earns 50 EXP, once');

-- ------------------------------------------------------------ each: both must reach the target
select tests.act_as('k2@test');
insert into kx select 'each', public.create_couple_challenge('', 'reps', null, 'each', 10, 1)::text;
select tests.ok((select v::jsonb ->> 'title' = '10 reps' and v::jsonb ->> 'activity' = 'any' from kx where k = 'each'),
  'an empty name gets a plain title; no activity means any');
select tests.act_as('k1@test');
select null from public.respond_couple_challenge((select (v::jsonb ->> 'id')::uuid from kx where k = 'each'), true);
select null from public.log_my_activity('pushups', 'reps', 25, 'kx-k1-pu');
select tests.ok((select c ->> 'status' = 'active' from jsonb_array_elements(public.get_couple_hub() -> 'challenges') c
                  where c ->> 'id' = (select v::jsonb ->> 'id' from kx where k = 'each')),
  'one partner alone does not finish an "each" challenge');
select tests.act_as('k2@test');
select null from public.log_my_activity('squats', 'reps', 10, 'kx-k2-sq');
select tests.ok((select c ->> 'status' = 'completed' from jsonb_array_elements(public.get_couple_hub() -> 'challenges') c
                  where c ->> 'id' = (select v::jsonb ->> 'id' from kx where k = 'each')),
  'it completes when both reach it');

-- ------------------------------------------------------------ limits, decline, cancel, expiry
select tests.act_as('k1@test');
insert into kx select 'c1', public.create_couple_challenge('Steps', 'steps', null, 'together', 20000, 7)::text;
insert into kx select 'c2', public.create_couple_challenge('Planks', 'seconds', 'plank', 'each', 120, 5)::text;
insert into kx select 'c3', public.create_couple_challenge('Active', 'active_days', null, 'each', 3, 5)::text;
select tests.throws($$select public.create_couple_challenge('Fourth', 'minutes', null, 'together', 30, 2)$$, 'at most 3 open', '3 couple');
select tests.act_as('k2@test');
select tests.throws(format('select public.cancel_couple_challenge(%L)', (select v::jsonb ->> 'id' from kx where k = 'c1')),
  'only the proposer withdraws a proposal', 'Decline');
select null from public.respond_couple_challenge((select (v::jsonb ->> 'id')::uuid from kx where k = 'c1'), false);
select null from public.respond_couple_challenge((select (v::jsonb ->> 'id')::uuid from kx where k = 'c3'), true);
select null from public.cancel_couple_challenge((select (v::jsonb ->> 'id')::uuid from kx where k = 'c3'));
select tests.act_as('k1@test');
select null from public.cancel_couple_challenge((select (v::jsonb ->> 'id')::uuid from kx where k = 'c2'));
select tests.ok((select string_agg(c ->> 'status', ',' order by c ->> 'title') = 'cancelled,cancelled,declined'
                   from jsonb_array_elements(public.get_couple_hub() -> 'challenges') c where c ->> 'title' in ('Active', 'Planks', 'Steps')),
  'declined and cancelled (either partner can stop an active one)');
select tests.throws(format('select public.cancel_couple_challenge(%L)', (select v::jsonb ->> 'id' from kx where k = 'walk')),
  'finished challenges stay finished', 'already ended');

reset role;
insert into public.couple_challenges (couple_id, created_by, title, kind, activity, mode, target, days, status, created_on, starts_on, ends_on)
select public._user_couple(tests.user_id('k1@test')), tests.user_id('k1@test'), 'Old', 'steps', 'step', 'together', 999999, 2, 'active',
       d - 5, d - 5, d - 4 from (select v::date as d from kx where k = 'today') x;
insert into public.couple_challenges (couple_id, created_by, title, kind, activity, mode, target, days, status, created_on)
select public._user_couple(tests.user_id('k1@test')), tests.user_id('k1@test'), 'Stale invite', 'steps', 'step', 'together', 100, 2, 'invited',
       d - 5 from (select v::date as d from kx where k = 'today') x;
select tests.act_as('k1@test');
select tests.ok((select string_agg(c ->> 'status', ',' order by c ->> 'title') = 'expired,expired'
                   from jsonb_array_elements(public.get_couple_hub() -> 'challenges') c where c ->> 'title' in ('Old', 'Stale invite')),
  'unfinished challenges and old invitations expire');

-- ------------------------------------------------------------ achievements
insert into kx select 'hub2', public.get_couple_hub()::text;
select tests.ok((select a -> 'unlocked' ? 'couple' from kx, jsonb_array_elements(v::jsonb -> 'achievements') a
                  where k = 'hub2' and a ->> 'key' = 'team_first'), 'Team effort unlocks for the couple');
select tests.ok((select a -> 'unlocked' ? 'me' and a -> 'unlocked' ? 'partner' from kx, jsonb_array_elements(v::jsonb -> 'achievements') a
                  where k = 'hub2' and a ->> 'key' = 'first_move'), 'First move unlocks for each partner');
select tests.ok((select a -> 'unlocked' = 'null'::jsonb from kx, jsonb_array_elements(v::jsonb -> 'achievements') a
                  where k = 'hub2' and a ->> 'key' = 'team_five'), 'Dream team is still locked');

-- ------------------------------------------------------------ privacy of the hub
select tests.ok((select (v::jsonb -> 'members' -> 0 ->> 'is_me')::boolean and (v::jsonb -> 'members' -> 0 -> 'week' ->> 'minutes')::numeric = 60
                        and v::jsonb -> 'members' -> 1 -> 'week' = 'null'::jsonb
                        and not (v::jsonb -> 'members' -> 1 ->> 'shared')::boolean
                        and (v::jsonb -> 'members' -> 1 ->> 'active_days_week')::int = 1
                        and not (v::jsonb -> 'together' ->> 'visible')::boolean and v::jsonb -> 'together' -> 'week' = 'null'::jsonb
                        and (v::jsonb -> 'together' ->> 'both_active_days_week')::int = 1
                   from kx where k = 'hub2'),
  'a partner''s minutes and steps stay private until they share their summary');
select tests.act_as('k2@test');
select null from public.set_my_health_sharing(true, false, false, false);
select tests.act_as('k1@test');
select null from public.set_my_health_sharing(true, false, false, false);
select tests.ok((select (h -> 'together' ->> 'visible')::boolean and (h -> 'together' -> 'week' ->> 'minutes')::numeric = 95
                        and (h -> 'members' -> 1 -> 'week' ->> 'reps')::numeric = 10
                   from (select public.get_couple_hub() as h) x),
  'with both sharing, the week''s totals show together');

-- ------------------------------------------------------------ events
reset role;
insert into public.fitness_events (key, name, description, starts_on, ends_on, exp_multiplier,
  challenge_title, challenge_kind, challenge_activity, challenge_mode, challenge_target, challenge_days)
select 'double-week', 'Double EXP week', 'Everything counts twice.', d - 1, d + 5, 2,
       'Holiday steps', 'steps', 'step', 'together', 30000, 7
  from (select v::date as d from kx where k = 'today') x;
insert into public.fitness_events (key, name, starts_on, ends_on)
select 'later', 'Far future', d + 90, d + 92 from (select v::date as d from kx where k = 'today') x;
select tests.act_as('k1@test');
select null from public.get_my_fitness();
reset role;
select tests.ok((select (detail ->> 'multiplier')::numeric = 2
                        and amount = 2 * ((detail ->> 'active')::int + (detail ->> 'reps')::int + (detail ->> 'minutes')::int
                                          + (detail ->> 'steps')::int + (detail ->> 'food')::int + (detail ->> 'water')::int)
                   from public.fitness_exp_ledger
                  where user_id = tests.user_id('k1@test') and source_key = 'day:' || (select v from kx where k = 'today')),
  'an event doubles the day''s activity EXP');
select tests.act_as('k1@test');
insert into kx select 'hub3', public.get_couple_hub()::text;
select tests.ok((select jsonb_array_length(v::jsonb -> 'events') = 1 and (v::jsonb -> 'events' -> 0 ->> 'active')::boolean
                        and v::jsonb -> 'events' -> 0 -> 'challenge' ->> 'title' = 'Holiday steps'
                   from kx where k = 'hub3'), 'current events show (far-future ones don''t yet)');
insert into kx select 'ev', public.create_couple_challenge('ignored', 'reps', 'x', 'each', 1, 1,
  (select (v::jsonb -> 'events' -> 0 ->> 'id')::uuid from kx where k = 'hub3'))::text;
select tests.ok((select v::jsonb ->> 'title' = 'Holiday steps' and (v::jsonb ->> 'target')::int = 30000 and v::jsonb -> 'event' ->> 'name' = 'Double EXP week'
                   from kx where k = 'ev'), 'starting the featured challenge uses the event''s settings');
select tests.act_as('k3@test');
select tests.throws(format('select public.create_couple_challenge(null, null, null, null, null, null, %L)',
  (select v::jsonb -> 'events' -> 0 ->> 'id' from kx where k = 'hub3')), 'solo spaces cannot start it either', 'partner first');
-- These events are global: remove them so later suites (and the browser
-- tests that share this database) don't earn double EXP.
reset role;
delete from public.fitness_events where key in ('double-week', 'later');
select tests.ok((select event_id is null from public.couple_challenges where title = 'Holiday steps'),
  'removing an event keeps challenges started from it');

-- ------------------------------------------------------------ deleting health data
select tests.act_as('k2@test');
select null from public.delete_my_health_data('DELETE');
reset role;
select tests.ok(not exists (select 1 from public.achievement_unlocks where user_id = tests.user_id('k2@test'))
                and exists (select 1 from public.achievement_unlocks where user_id is null
                              and couple_id = public._user_couple(tests.user_id('k1@test'))),
  'personal achievements go with health data; couple ones stay');

-- ------------------------------------------------------------ switching spaces keeps your own data
-- k3 has been alone in "Kit alone". They log health data and earn EXP, then
-- switch to k4's space with an invite: the solo space goes, their data stays.
reset role;
insert into auth.users (email) values ('k4@test') on conflict do nothing;
select tests.act_as('k4@test');
select null from public.create_couple('Lanterns', 'Asia/Singapore', 'Lou');
insert into kx select 'invite4', token from public.create_couple_invite(72);
select tests.act_as('k3@test');
select null from public.save_my_health_profile('{"birth_date": "1994-03-02", "sex": "female", "height_cm": 160, "weight_kg": 55, "activity_level": "light", "goal": "maintain"}');
select null from public.log_my_activity('walk', 'minutes', 25, 'k3-walk-before-switch');
select null from public.log_my_weight(55.2);
select null from public.add_my_water(250, 'k3-water-before-switch');
select null from public.log_my_food('lunch', '[{"name": "Laksa", "calories": 600}]'::jsonb, null, 'k3-food-before-switch', null);
insert into kx select 'k3exp', (public.get_my_fitness() ->> 'total_exp');
select null from public.switch_to_partner_space((select v from kx where k = 'invite4'), 'Kit');
reset role;
select tests.ok(not exists (select 1 from public.couples where name = 'Kit alone'), 'the solo space is deleted');
select tests.ok((select count(*) = 1 from public.health_profiles p where p.user_id = tests.user_id('k3@test')
                   and p.couple_id = public._user_couple(tests.user_id('k4@test')))
                and (select count(*) = 1 from public.activity_logs where user_id = tests.user_id('k3@test'))
                and (select count(*) = 1 from public.weight_logs where user_id = tests.user_id('k3@test'))
                and (select count(*) = 1 from public.water_logs where user_id = tests.user_id('k3@test'))
                and (select count(*) = 1 from public.food_entries where user_id = tests.user_id('k3@test')),
  'profile, activity, weight, water and meals come along to the new space');
select tests.act_as('k3@test');
select tests.ok((select (h ->> 'total_exp')::int >= (select v::int from kx where k = 'k3exp') and h -> 'members' is null
                   from (select public.get_my_fitness() as h) x),
  'the companion and its EXP come along too');
select tests.ok((select jsonb_array_length(public.get_couple_hub() -> 'members') = 2), 'and they are now in the couple hub');
