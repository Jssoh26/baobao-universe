-- Phase 2 tests: exercise balances/carryover, target history, corrections,
-- timezone boundaries, Telegram linking/verification, reminders and
-- cross-couple isolation. Runs after 10_phase1 (couples A and B exist).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
create temporary table ids2 (k text primary key, v text);
grant all on ids2 to authenticated, service_role;

-- Couple A is in Asia/Tokyo after the phase 1 tests; use Singapore here.
update public.couples set timezone = 'Asia/Singapore'
 where id = (select couple_id from public.couple_members where user_id = tests.user_id('a1@test'));

-- ------------------------------------------------------------ setup
select tests.act_as('a2@test');
insert into ids2 select 'a2_push', (public.add_my_exercise('Push-ups', 10)) ->> 'id';
select tests.throws($$select public.add_my_exercise('pushups', 5)$$, 'duplicate exercise name rejected', 'already have');
select tests.throws($$select public.add_my_exercise('!!!', 5)$$, 'exercise needs letters or numbers', 'letters or numbers');
select tests.throws($$select public.add_my_exercise('Squats', 0)$$, 'target must be positive', 'Daily target');

reset role; select tests.clear_claims(); select tests.act_as('a1@test');
insert into ids2 select 'a1_sit', (public.add_my_exercise('Sit-ups', 20)) ->> 'id';
insert into ids2 select 'a1_jj', (public.add_my_exercise('Jumping jacks', 30)) ->> 'id';
select tests.throws($$insert into public.exercises (couple_id, user_id, name, slug)
                      values (public.current_couple_id(), auth.uid(), 'x', 'x')$$,
                    'exercises are not directly writable', 'permission denied');
select tests.throws(format($$select public.log_my_exercise(%L, 5, 'key-key-key-1')$$, (select v from ids2 where k = 'a2_push')),
                    'cannot log against partner''s exercise', 'not on your list');

-- Move the schedule back so we can play out a week: targets start Mon 2026-11-02.
reset role; select tests.clear_claims();
update public.exercise_targets set effective_from = '2026-11-02';

create function pg_temp.log_as(p_user text, p_ex text, p_day date, p_reps int, p_key text) returns jsonb
language sql as $$
  select public._record_exercise_log(tests.user_id(p_user), (select v::uuid from ids2 where k = p_ex),
    p_reps, (p_day + time '12:00') at time zone 'Asia/Singapore', 'web', p_key)
$$;

create function pg_temp.bal(p_user text, p_ex text, p_day date) returns text
language sql as $$
  select format('%s+%s-%s=%s', b.daily_target, b.carryover, b.logged, b.remaining)
    from public.exercise_balances(tests.user_id(p_user), p_day) b
   where b.exercise_id = (select v::uuid from ids2 where k = p_ex)
$$;

-- The example from the brief: partner owes 10 push-ups.
select pg_temp.log_as('a2@test', 'a2_push', '2026-11-02', 7, 'mon-7');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-02') = '10+0-7=3', 'Mon: 10 due, 7 done, 3 left');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-03') = '10+3-0=13', 'Tue starts at 13 (10 + 3 carried)');
select pg_temp.log_as('a2@test', 'a2_push', '2026-11-03', 15, 'tue-15');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-03') = '10+3-15=0', 'Tue: 15 done clears 13');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-04') = '10+0-0=10', 'Wed starts at the normal 10 (no credit for extra)');

-- Missed days add the full target each day.
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-06') = '10+20-0=30', 'Wed and Thu missed: Fri owes 30');
select pg_temp.log_as('a2@test', 'a2_push', '2026-11-06', 12, 'fri-a');
select pg_temp.log_as('a2@test', 'a2_push', '2026-11-06', 8, 'fri-b');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-06') = '10+20-20=10', 'several check-ins in one day add up');

-- Separate balances per exercise and per person.
select pg_temp.log_as('a1@test', 'a1_sit', '2026-11-02', 20, 'a1-sit-mon');
select tests.ok(pg_temp.bal('a1@test', 'a1_sit', '2026-11-03') = '20+0-0=20', 'own 20 sit-up balance unaffected by partner');
select tests.ok(pg_temp.bal('a1@test', 'a1_jj', '2026-11-03') = '30+30-0=60', 'jumping jacks carry separately');

-- Idempotency
select tests.ok((pg_temp.log_as('a2@test', 'a2_push', '2026-11-06', 12, 'fri-a') ->> 'duplicate')::boolean,
                'same idempotency key returns the original log');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-06') = '10+20-20=10', 'duplicate does not count twice');

-- Target change from a later day keeps history.
insert into public.exercise_targets (exercise_id, couple_id, effective_from, daily_target)
select v::uuid, (select couple_id from public.couple_members where user_id = tests.user_id('a2@test')), '2026-11-05', 20
  from ids2 where k = 'a2_push';
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-04') = '10+0-0=10', 'days before a target change keep the old target');
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-06') = '20+30-20=30', 'target change applies from its date onward');
reset role; select tests.clear_claims();
delete from public.exercise_targets where effective_from = '2026-11-05';

-- Correction: Monday's 7 was really 4. Tuesday's carry becomes 6, so 15 still clears it.
select tests.act_as('a2@test');
insert into ids2 select 'mon_log', id::text from public.exercise_logs where idempotency_key = 'mon-7';
select tests.ok((public.correct_my_exercise_log((select v::uuid from ids2 where k = 'mon_log'), 4) -> 'replacement' ->> 'reps') = '4',
                'correction records a replacement');
reset role; select tests.clear_claims();
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-03') = '10+6-15=1', 'later days recalculated after correction (carry 6, 1 left on Tue)');
select tests.ok((select count(*) from public.exercise_logs where idempotency_key in ('mon-7', 'fix:' || (select v from ids2 where k = 'mon_log'))) = 2,
                'original kept (voided) for history, replacement added');
select tests.act_as('a2@test');
select tests.ok((public.correct_my_exercise_log((select v::uuid from ids2 where k = 'mon_log'), 4) ->> 'duplicate')::boolean,
                'repeating the same correction is a no-op');
-- Remove Tuesday's 15 entirely: Wed now owes 10 + (10+6) = 26.
select public.correct_my_exercise_log((select id from public.exercise_logs where idempotency_key = 'tue-15'), 0);
reset role; select tests.clear_claims();
select tests.ok(pg_temp.bal('a2@test', 'a2_push', '2026-11-04') = '10+16-0=26', 'removing a log recalculates the following days');

select tests.act_as('a1@test');
select tests.throws(format($$select public.correct_my_exercise_log(%L, 1)$$, (select id from public.exercise_logs where idempotency_key = 'fri-a')),
                    'cannot correct partner''s log', 'own check-ins');
select tests.throws(format($$select public.correct_my_exercise_log(%L, 4)$$, (select v from ids2 where k = 'mon_log')),
                    'repeating partner''s earlier correction is refused, not returned as a duplicate', 'own check-ins');

-- Target changes via the API start tomorrow; same-day fix on creation day.
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
insert into ids2 select 'a1_squat', (public.add_my_exercise('Squats', 10)) ->> 'id';
select tests.ok((public.set_my_exercise_target((select v::uuid from ids2 where k = 'a1_squat'), 12) ->> 'effective_from')::date
                = public.couple_today(public.current_couple_id()), 'target fix on the day an exercise is added applies today');
select tests.ok((public.set_my_exercise_target((select v::uuid from ids2 where k = 'a1_sit'), 25) ->> 'effective_from')::date
                = public.couple_today(public.current_couple_id()) + 1, 'target changes to existing exercises start tomorrow');
select tests.ok((select daily_target from public.exercise_balances(auth.uid(), public.couple_today(public.current_couple_id()))
                  where exercise_id = (select v::uuid from ids2 where k = 'a1_sit')) = 20, 'today keeps the old target');
select tests.ok((select daily_target from public.exercise_balances(auth.uid(), public.couple_today(public.current_couple_id()) + 1)
                  where exercise_id = (select v::uuid from ids2 where k = 'a1_sit')) = 25, 'tomorrow uses the new target');

-- Archiving pauses the exercise from tomorrow and clears its carryover.
select public.archive_my_exercise((select v::uuid from ids2 where k = 'a1_squat'));
select tests.ok(not exists (select 1 from public.exercise_balances(auth.uid(), public.couple_today(public.current_couple_id()) + 2)
                             where exercise_id = (select v::uuid from ids2 where k = 'a1_squat') and remaining > 0),
                'removed exercise owes nothing after removal');
select tests.ok((select (public.add_my_exercise('squat', 5)) ->> 'id') = (select v from ids2 where k = 'a1_squat'),
                're-adding an exercise reactivates the same record');

-- ------------------------------------------------------------ timezone boundary
reset role; select tests.clear_claims();
create function pg_temp.day_for(p_user text, p_at timestamptz, p_key text) returns date
language sql as $$
  select (public._record_exercise_log(tests.user_id(p_user), (select v::uuid from ids2 where k = 'a1_jj'), 1, p_at, 'web', p_key)
          ->> 'workout_date')::date
$$;
select tests.ok(pg_temp.day_for('a1@test', '2026-11-10 15:59:59+00', 'tz-1') = '2026-11-10', '23:59:59 Singapore counts for that day');
select tests.ok(pg_temp.day_for('a1@test', '2026-11-10 16:00:00+00', 'tz-2') = '2026-11-11', '00:00 Singapore is the next day');
update public.couples set timezone = 'America/New_York'
 where id = (select couple_id from public.couple_members where user_id = tests.user_id('a1@test'));
select tests.ok(pg_temp.day_for('a1@test', '2026-11-10 16:00:00+00', 'tz-3') = '2026-11-10', 'same instant is still the 10th in New York');
update public.couples set timezone = 'Asia/Singapore'
 where id = (select couple_id from public.couple_members where user_id = tests.user_id('a1@test'));

-- ------------------------------------------------------------ cross-couple isolation
select tests.act_as('b1@test');
insert into ids2 select 'b1_push', (public.add_my_exercise('Push-ups', 50)) ->> 'id';
select tests.ok((select count(*) from public.exercises) = 1, 'couple B sees only its own exercises');
select tests.ok((select count(*) from public.exercise_logs) = 0, 'couple B cannot read couple A logs');
select tests.ok((select count(*) from public.exercise_targets) = 1, 'couple B cannot read couple A targets');
select tests.throws(format($$select * from public.exercise_balances(%L, current_date)$$, tests.user_id('a2@test')),
                    'couple B cannot compute couple A balances', 'Not allowed');
select tests.throws(format($$select public.log_my_exercise(%L, 5, 'key-key-key-2')$$, (select v from ids2 where k = 'a2_push')),
                    'couple B cannot log against couple A exercise', 'not on your list');
select tests.throws(format($$select public.correct_my_exercise_log(%L, 1)$$, (select id from public.exercise_logs where idempotency_key = 'fri-a')),
                    'couple B cannot correct couple A log', 'own check-ins');
select tests.throws(format($$select public.set_my_exercise_target(%L, 1)$$, (select v from ids2 where k = 'a2_push')),
                    'couple B cannot change couple A target', 'not on your list');
select tests.throws(format($$select public.archive_my_exercise(%L)$$, (select v from ids2 where k = 'a2_push')),
                    'couple B cannot archive couple A exercise', 'not on your list');
select tests.throws($$update public.exercise_logs set reps = 1$$, 'logs are not directly updatable', 'permission denied');
select tests.throws($$delete from public.exercise_logs$$, 'logs are not directly deletable', 'permission denied');
select tests.ok(jsonb_array_length(public.get_exercise_overview() -> 'members') = 2
                and not (public.get_exercise_overview()::text like '%Sit-ups%'), 'overview only contains couple B');
select tests.throws($$select public.tg_balance(1, 1, 'private')$$, 'authenticated cannot call bot functions', 'permission denied');
select tests.throws($$select public.claim_due_reminders()$$, 'authenticated cannot claim reminders', 'permission denied');
select tests.throws($$select * from public.telegram_link_codes$$, 'link codes are not readable', 'permission denied');

reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok(public.get_exercise_overview()::text like '%Push-ups%' and public.get_exercise_overview()::text like '%Sit-ups%',
                'partner overview shows both partners'' exercises');

reset role; select tests.clear_claims(); select tests.act_as(null);
select tests.throws($$select * from public.exercise_logs$$, 'anon cannot read logs', 'permission denied');
select tests.throws($$select public.get_exercise_overview()$$, 'anon cannot read overview', 'permission denied');

-- ------------------------------------------------------------ telegram linking
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
insert into ids2 select 'a1_code_old', public.create_telegram_link_code('account') ->> 'code';
insert into ids2 select 'a1_code', public.create_telegram_link_code('account') ->> 'code';
select tests.ok((select v from ids2 where k = 'a1_code') ~ '^[A-HJ-NP-Z2-9]{8}$', 'link code is 8 unambiguous characters');
reset role; select tests.clear_claims(); select tests.act_as('a2@test');
insert into ids2 select 'a2_code', public.create_telegram_link_code('account') ->> 'code';
insert into ids2 select 'a2_group', public.create_telegram_link_code('group') ->> 'code';
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
insert into ids2 select 'b1_code', public.create_telegram_link_code('account') ->> 'code';
insert into ids2 select 'b1_group', public.create_telegram_link_code('group') ->> 'code';

reset role; select tests.clear_claims(); set role service_role;
select tests.throws(format($$select public.tg_link_account(%L, 1001, 'alice', 'Alice')$$, (select v from ids2 where k = 'a1_code_old')),
                    'superseded link code rejected', 'BAD_CODE');
select public.tg_link_account((select v from ids2 where k = 'a1_code'), 1001, 'alice', 'Alice');
select tests.throws(format($$select public.tg_link_account(%L, 1001, 'alice', 'Alice')$$, (select v from ids2 where k = 'a1_code')),
                    'link code is single-use', 'BAD_CODE');
select tests.throws(format($$select public.tg_link_account(%L, 1001, 'x', 'x')$$, (select v from ids2 where k = 'b1_code')),
                    'one Telegram account cannot link to two people', 'TAKEN');
select public.tg_link_account(lower((select v from ids2 where k = 'a2_code')), 1002, 'andy', 'Andy');
select public.tg_link_account((select v from ids2 where k = 'b1_code'), 2001, 'bea', 'Bea');
reset role; update public.telegram_link_codes set expires_at = now() - interval '1 second' where purpose = 'group'
  and user_id = tests.user_id('b1@test');
set role service_role;
select tests.throws(format($$select public.tg_link_group(%L, 2001, -900, 'B group')$$, (select v from ids2 where k = 'b1_group')),
                    'expired group code rejected', 'BAD_CODE');
select tests.throws(format($$select public.tg_link_group(%L, 1001, -100, 'A group')$$, (select v from ids2 where k = 'a2_group')),
                    'group code must be posted by its creator', 'NOT_OWNER');
select public.tg_link_group((select v from ids2 where k = 'a2_group'), 1002, -100, 'A group');

-- Sender and chat verification
select tests.throws($$select public.tg_context(9999, 9999, 'private')$$, 'unlinked Telegram user rejected', 'NOT_LINKED');
select tests.throws($$select public.tg_context(1001, 1002, 'private')$$, 'DM must be the sender''s own chat', 'WRONG_CHAT');
select tests.throws($$select public.tg_context(2001, -100, 'supergroup')$$, 'other couple''s member rejected in group A', 'WRONG_CHAT');
select tests.throws($$select public.tg_context(1001, -555, 'group')$$, 'unlinked group rejected', 'WRONG_CHAT');
select tests.ok((public.tg_context(1001, -100, 'group') ->> 'chat_kind') = 'group', 'linked member accepted in linked group');
select tests.throws($$select public.tg_log(1001, -100, 'group', 77, now(), 'pushups', 5, null, 'tg:-100:77')$$,
                    'cannot log an exercise you do not have (partner''s push-ups)', 'UNKNOWN_EXERCISE');
select tests.ok((public.tg_log(1001, -100, 'group', 78, now(), 'sit ups', 5, '{"chat_id": -100, "message_id": 70}', 'tg:-100:78')
                 ->> 'exercise_name') = 'Sit-ups', '"sit ups" matches Sit-ups');
select tests.throws($$select public.tg_log(1001, -100, 'group', 79, now(), 'situps', 5, '{"chat_id": -100, "message_id": 70}', 'tg:-100:79')$$,
                    'the same video cannot count twice for one exercise', 'already counted');
select tests.ok((public.tg_log(1001, -100, 'group', 80, now(), 'jumping jacks', 5, '{"chat_id": -100, "message_id": 70}', 'tg:-100:80')
                 ->> 'duplicate')::boolean = false, 'one video may cover two different exercises');
select public.tg_group_migrated(-100, -1000100);
select tests.ok((public.tg_context(1001, -1000100, 'supergroup') ->> 'chat_kind') = 'group', 'group upgrade to supergroup keeps the link');
select tests.ok(public.tg_claim_update(5000) and not public.tg_claim_update(5000), 'an update is claimed only once');
select public.tg_finish_update(5000, false);
select tests.ok(public.tg_claim_update(5000), 'a failed update can be retried');

-- ------------------------------------------------------------ reminders
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select public.set_my_reminder(true, '07:30', 'group');
reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select public.set_my_reminder(true, '21:00', 'dm');
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select public.set_my_reminder(true, '07:30', 'group');  -- New York, no group linked → DM fallback
reset role; select tests.clear_claims(); set role service_role;
-- 07:29 Singapore: nothing due
select tests.ok(jsonb_array_length(public.claim_due_reminders('2026-12-01 23:29:00+00')) = 0, 'nothing before reminder time');
-- 07:35 Singapore: only a1
select tests.ok((select jsonb_agg(r ->> 'destination') from jsonb_array_elements(public.claim_due_reminders('2026-12-01 23:35:00+00')) r)
                = '["group"]'::jsonb, 'a1 reminder due at 07:30 local, sent to the linked group');
select tests.ok(jsonb_array_length(public.claim_due_reminders('2026-12-01 23:40:00+00')) = 0, 'claimed reminder is not sent twice');
select tests.ok((select count(*) from public.reminder_deliveries where status = 'claimed') = 1, 'one delivery claimed');
select public.finish_reminder(tests.user_id('a1@test'), '2026-12-02', false, 'Telegram 502');
select tests.ok(jsonb_array_length(public.claim_due_reminders('2026-12-01 23:45:00+00')) = 1, 'failed reminder is retried');
select public.finish_reminder(tests.user_id('a1@test'), '2026-12-02', true);
select tests.ok(jsonb_array_length(public.claim_due_reminders('2026-12-02 03:00:00+00')) = 0, 'no reminders outside the 3-hour window');
-- 07:30 New York = 12:30 UTC; b1 has no group → DM
select tests.ok((select r ->> 'chat_id' from jsonb_array_elements(public.claim_due_reminders('2026-12-02 12:31:00+00')) r
                  where r ->> 'display_name' = 'Bea') = '2001', 'group destination without a linked group falls back to DM');
select public.finish_reminder(tests.user_id('b1@test'), '2026-12-02', true);
-- 13:05 UTC = 21:05 Singapore: Andy's 21:00 DM reminder is due; Bea is not sent again.
select tests.ok((select jsonb_agg(r ->> 'display_name') from jsonb_array_elements(public.claim_due_reminders('2026-12-02 13:05:00+00')) r)
                = '["Andy"]'::jsonb, 'evening reminder due at its own local time; nobody is reminded twice');

reset role; select tests.clear_claims();
\echo 'PASS: phase 2 balances, carryover, corrections, target history, timezone boundaries, Telegram linking/verification, reminders, couple isolation'
