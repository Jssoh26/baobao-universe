-- Phase 2b tests: stats from the shared ledger — completion (capped, carryover
-- separate), on-time rate, current/longest streaks, missed days, no-goal days,
-- target changes, corrected/removed check-ins, weekly totals, and privacy.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
insert into auth.users (email) values ('sia@test'), ('sam@test');
select tests.act_as('sia@test');
create temporary table ids3 (k text primary key, v text);
grant all on ids3 to authenticated;
insert into ids3 select 'couple', public.create_couple('Stats', 'Asia/Singapore', 'Sia');
insert into ids3 select 'inv', token from public.create_couple_invite(72);
reset role; select tests.clear_claims(); select tests.act_as('sam@test');
select public.accept_couple_invite((select v from ids3 where k = 'inv'), 'Sam');
reset role; select tests.clear_claims();

-- Sia: Push-ups from 28 Oct, Sit-ups from 4 Nov; push-up target 10 → 15 on 9 Nov;
-- everything removed 10–11 Nov (no-goal days), back on 12 Nov. "Today" = 13 Nov.
insert into public.exercises (id, couple_id, user_id, name, slug, created_at)
values (gen_random_uuid(), (select v::uuid from ids3 where k = 'couple'), tests.user_id('sia@test'), 'Push-ups', 'pushup', '2026-10-28'),
       (gen_random_uuid(), (select v::uuid from ids3 where k = 'couple'), tests.user_id('sia@test'), 'Sit-ups', 'situp', '2026-11-04');
insert into ids3 select 'P', id::text from public.exercises where user_id = tests.user_id('sia@test') and slug = 'pushup';
insert into ids3 select 'S', id::text from public.exercises where user_id = tests.user_id('sia@test') and slug = 'situp';

insert into public.exercise_targets (exercise_id, couple_id, effective_from, daily_target, paused)
select (select v::uuid from ids3 where k = x.k), (select v::uuid from ids3 where k = 'couple'), x.d::date, x.t, x.p
  from (values ('P', '2026-10-28', 10, false), ('S', '2026-11-04', 20, false),
               ('P', '2026-11-09', 15, false),
               ('P', '2026-11-10', 0, true), ('S', '2026-11-10', 0, true),
               ('P', '2026-11-12', 10, false), ('S', '2026-11-12', 20, false)) as x(k, d, t, p);

create function pg_temp.log3(p_ex text, p_day date, p_reps int) returns uuid language sql as $$
  select (public._record_exercise_log(tests.user_id('sia@test'), (select v::uuid from ids3 where k = p_ex), p_reps,
          (p_day + time '20:00') at time zone 'Asia/Singapore', 'web', 'st:' || p_ex || p_day || ':' || p_reps || ':' || random(),
          null, null, null, null, p_day) ->> 'log_id')::uuid
$$;

select pg_temp.log3('P', d::date, 10) from generate_series('2026-10-28'::date, '2026-11-01', interval '1 day') d; -- 5 on time
select pg_temp.log3('P', '2026-11-02', 7);                                        -- 70%, 3 carried
select pg_temp.log3('P', '2026-11-03', 13);                                       -- clears carry; 100% (capped), on time
select pg_temp.log3('P', '2026-11-04', 10); select pg_temp.log3('S', '2026-11-04', 20);
-- 5 Nov missed entirely
select pg_temp.log3('P', '2026-11-06', 20); select pg_temp.log3('S', '2026-11-06', 40);
select pg_temp.log3('P', '2026-11-07', 10); select pg_temp.log3('S', '2026-11-07', 20);
select pg_temp.log3('P', '2026-11-08', 10);
insert into ids3 select 'S08', pg_temp.log3('S', '2026-11-08', 10)::text;           -- 75%, not on time
select pg_temp.log3('P', '2026-11-09', 15); select pg_temp.log3('S', '2026-11-09', 30);
insert into ids3 select 'P12', pg_temp.log3('P', '2026-11-12', 10)::text;
insert into ids3 select 'S12', pg_temp.log3('S', '2026-11-12', 20)::text;
select pg_temp.log3('P', '2026-11-13', 5);                                        -- today, in progress

create function pg_temp.st(p_days int) returns jsonb language sql as $$
  select m from jsonb_array_elements(public._exercise_couple_stats((select v::uuid from ids3 where k = 'couple'), p_days, '2026-11-13') -> 'members') m
   where m ->> 'display_name' = 'Sia'
$$;
create function pg_temp.day(p_date text) returns jsonb language sql as $$
  select d from jsonb_array_elements(pg_temp.st(30) -> 'days') d where d ->> 'date' = p_date
$$;

-- ---------------------------------------------------------------- day details
select tests.ok((pg_temp.day('2026-11-02') ->> 'completion')::numeric = 0.7, 'partial day: 7/10 = 70%');
select tests.ok((pg_temp.day('2026-11-03') ->> 'completion')::numeric = 1
                and (pg_temp.day('2026-11-03') ->> 'carryover')::int = 3
                and (pg_temp.day('2026-11-03') ->> 'logged')::int = 13
                and (pg_temp.day('2026-11-03') ->> 'on_time')::boolean,
                'completion capped at 100% (13/10); carryover 3 shown separately; cleared → on time');
select tests.ok((pg_temp.day('2026-11-05') ->> 'completion')::numeric = 0 and not (pg_temp.day('2026-11-05') ->> 'on_time')::boolean,
                'missed day: 0%, not on time');
select tests.ok((pg_temp.day('2026-11-06') ->> 'carryover')::int = 30 and (pg_temp.day('2026-11-06') ->> 'completion')::numeric = 1
                and (pg_temp.day('2026-11-06') ->> 'on_time')::boolean, 'missed targets carry (10 + 20) and can be cleared next day');
select tests.ok((pg_temp.day('2026-11-08') ->> 'completion')::numeric = 0.75, 'two exercises weigh equally: (100% + 50%) / 2');
select tests.ok((pg_temp.day('2026-11-08') ->> 'target')::int = 30 and (pg_temp.day('2026-11-09') ->> 'target')::int = 35,
                'target change applies from its date; earlier days keep the old target');
select tests.ok(not (pg_temp.day('2026-11-10') ->> 'scheduled')::boolean and (pg_temp.day('2026-11-10') ->> 'completion') is null
                and not (pg_temp.day('2026-11-11') ->> 'scheduled')::boolean, 'removed-exercise days are no-goal days');
select tests.ok((pg_temp.day('2026-11-12') ->> 'carryover')::int = 0, 'carryover cleared after no-goal days');
select tests.ok(not (pg_temp.day('2026-10-27') ->> 'scheduled')::boolean, 'days before any target are no-goal days');
select tests.ok((pg_temp.day('2026-11-13') ->> 'in_progress')::boolean and (pg_temp.day('2026-11-13') ->> 'completion')::numeric = 0.25,
                'today is in progress: (5/10 + 0/20) / 2 = 25%');
select tests.ok(jsonb_array_length(pg_temp.st(7) -> 'days') = 8 and jsonb_array_length(pg_temp.st(30) -> 'days') = 31,
                'calendar: 7 or 30 completed days plus today');

-- ---------------------------------------------------------------- summaries
-- 7-day window = 6–12 Nov: 06 ✓ 07 ✓ 08 ✗ 09 ✓ 10 – 11 – 12 ✓
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'scheduled_days')::int = 5
                and (pg_temp.st(7) -> 'summary' ->> 'on_time_days')::int = 4
                and (pg_temp.st(7) -> 'summary' ->> 'on_time_rate')::numeric = 0.8, '7-day on-time rate 4/5 skips no-goal days');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'avg_completion')::numeric = 0.95, '7-day average completion (1+1+.75+1+1)/5');
-- Streaks: 28 Oct–1 Nov (5) | 2 ✗ | 3–4 (2) | 5 ✗ | 6–7 (2) | 8 ✗ | 9, 12 (2: no-goal days skipped) | today unfinished
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'current_streak')::int = 2, 'current streak 2 (9 and 12 Nov; no-goal days skipped; unfinished today does not break it)');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'longest_streak')::int = 5, 'longest streak 5 (28 Oct–1 Nov, outside the 7-day window)');
select tests.ok((pg_temp.st(30) -> 'summary' ->> 'on_time_days')::int = 11 and (pg_temp.st(30) -> 'summary' ->> 'scheduled_days')::int = 14,
                '30-day window counts 11 of 14 scheduled days');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'total_reps')::int = 20+40+10+20+10+10+15+30+10+20+5, '7-day reps include today');

-- Weekly totals (weeks start Monday)
select tests.ok((select (w ->> 'reps')::int from jsonb_array_elements(pg_temp.st(30) -> 'weekly') w
                  where w ->> 'week_start' = '2026-11-09' and w ->> 'exercise' = 'Push-ups') = 15 + 10 + 5,
                'weekly push-up total for the week of 9 Nov');
select tests.ok((select (w ->> 'reps')::int from jsonb_array_elements(pg_temp.st(30) -> 'weekly') w
                  where w ->> 'week_start' = '2026-11-02' and w ->> 'exercise' = 'Sit-ups') = 20 + 40 + 20 + 10,
                'weekly sit-up total for the week of 2 Nov');

-- The ledger and the bot's balances agree
select tests.ok((select remaining from public.exercise_balances(tests.user_id('sia@test'), '2026-11-13')
                  where exercise_id = (select v::uuid from ids3 where k = 'S'))
                = (select (e ->> 'remaining')::int from jsonb_array_elements(pg_temp.day('2026-11-13') -> 'exercises') e
                    where e ->> 'name' = 'Sit-ups'), 'stats and bot balances come from the same ledger');

-- ---------------------------------------------------------------- partner with no exercises
select tests.ok((select m -> 'summary' from jsonb_array_elements(public._exercise_couple_stats((select v::uuid from ids3 where k = 'couple'), 7, '2026-11-13') -> 'members') m
                  where m ->> 'display_name' = 'Sam')
                = '{"total_reps": 0, "on_time_days": 0, "on_time_rate": null, "avg_completion": null, "current_streak": 0, "longest_streak": 0, "scheduled_days": 0, "carryover_today": null}'::jsonb,
                'partner without exercises: no rate (not 0%), no streak');

-- ---------------------------------------------------------------- corrections
-- Fix 8 Nov sit-ups 10 → 20: 8 Nov becomes on time; streak 6–12 Nov = 5 (with no-goal skip)
select public._void_exercise_log(tests.user_id('sia@test'), (select v::uuid from ids3 where k = 'S08'), 'test-fix-08', 'fix', 20);
select tests.ok((pg_temp.day('2026-11-08') ->> 'on_time')::boolean and (pg_temp.st(7) -> 'summary' ->> 'on_time_rate')::numeric = 1,
                'corrected check-in recalculates the day and the rate');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'current_streak')::int = 5 and (pg_temp.st(7) -> 'summary' ->> 'longest_streak')::int = 5,
                'after the fix: 6, 7, 8, 9, 12 Nov is a 5-day streak');

-- Finish today (push-ups 5 more, sit-ups 20): today counts toward the streak once on time.
select pg_temp.log3('P', '2026-11-13', 5); select pg_temp.log3('S', '2026-11-13', 20);
select tests.ok((pg_temp.day('2026-11-13') ->> 'on_time')::boolean and (pg_temp.st(7) -> 'summary' ->> 'current_streak')::int = 6
                and (pg_temp.st(7) -> 'summary' ->> 'longest_streak')::int = 6, 'finishing today extends the streak to 6');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'scheduled_days')::int = 5, 'today never enters the on-time rate');

-- Remove both 12 Nov check-ins: 12 Nov is missed, its 30 reps carry into today,
-- so today is no longer on time even though today's own targets are done.
select public._void_exercise_log(tests.user_id('sia@test'), (select v::uuid from ids3 where k = 'P12'), 'test-rm-p12', 'remove');
select public._void_exercise_log(tests.user_id('sia@test'), (select v::uuid from ids3 where k = 'S12'), 'test-rm-s12', 'remove');
select tests.ok(not (pg_temp.day('2026-11-12') ->> 'on_time')::boolean and (pg_temp.day('2026-11-12') ->> 'completion')::numeric = 0,
                'removed check-ins turn the day into a missed day');
select tests.ok((pg_temp.day('2026-11-13') ->> 'carryover')::int = 30 and (pg_temp.day('2026-11-13') ->> 'completion')::numeric = 1
                and not (pg_temp.day('2026-11-13') ->> 'on_time')::boolean,
                'carryover: today 100% complete but not on time until 30 carried reps are cleared');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'current_streak')::int = 0 and (pg_temp.st(7) -> 'summary' ->> 'longest_streak')::int = 5
                and (pg_temp.st(7) -> 'summary' ->> 'on_time_rate')::numeric = 0.8, 'streak resets; longest and rate recalculated');
select tests.ok((pg_temp.st(7) -> 'summary' ->> 'carryover_today')::int = 30, 'carryover owed today reported separately');

-- ---------------------------------------------------------------- access
select tests.act_as('sam@test');
select tests.ok(jsonb_array_length(public.get_exercise_stats(7) -> 'members') = 2, 'partner sees both people''s stats');
select tests.ok(public.get_exercise_stats(30)::text like '%Push-ups%', 'partner sees Sia''s exercises');
select tests.throws($$select public.get_exercise_stats(14)$$, 'only 7- or 30-day views', '7-day or 30-day');
select tests.throws(format($$select public._exercise_couple_stats(%L, 7, '2026-11-13')$$, (select v from ids3 where k = 'couple')),
                    'internal stats function is not callable by users', 'permission denied');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok(not (public.get_exercise_stats(30)::text like '%Sia%') and not (public.get_exercise_stats(30)::text like '%Sam%'),
                'another couple''s stats never include Sia or Sam');
select tests.throws(format($$select * from public.exercise_ledger(%L, '2026-11-13')$$, tests.user_id('sia@test')),
                    'another couple cannot read Sia''s ledger', 'Not allowed');
select tests.throws(format($$select public._exercise_person_stats(%L, 7, '2026-11-13')$$, tests.user_id('sia@test')),
                    'another couple cannot call the per-person stats', 'permission denied');

reset role; select tests.clear_claims(); select tests.act_as(null);
select tests.throws($$select public.get_exercise_stats(7)$$, 'anon cannot read stats', 'permission denied');

reset role; select tests.clear_claims();
\echo 'PASS: phase 2b stats — capped completion, carryover, on-time rate, streaks, missed/no-goal days, target changes, corrections, weekly totals, privacy'
