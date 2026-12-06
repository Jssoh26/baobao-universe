-- Phase 5 tests: Google Calendar tables are server-only; OAuth state is
-- single-use and expires; settings changes drop caches; revocation and
-- disconnect wipe credentials and cached events.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();

-- ---------------------------------------------------------------- no client access
select tests.act_as('a1@test');
select tests.throws($$select * from public.google_connections$$, 'members cannot read connections (tokens)', 'permission denied');
select tests.throws($$select * from public.google_calendars$$, 'members cannot read calendar rows directly', 'permission denied');
select tests.throws($$select * from public.google_event_cache$$, 'members cannot read cached events', 'permission denied');
select tests.throws($$select * from public.google_oauth_states$$, 'members cannot read OAuth states', 'permission denied');
select tests.throws($$select public.gcal_get(auth.uid())$$, 'members cannot call server functions', 'permission denied');
select tests.throws($$select public.gcal_disconnect(auth.uid())$$, 'members cannot call disconnect directly', 'permission denied');
reset role; select tests.clear_claims(); select tests.act_as(null);
select tests.throws($$select * from public.google_event_cache$$, 'anon cannot read cached events', 'permission denied');

-- ---------------------------------------------------------------- service role
reset role; select tests.clear_claims(); set role service_role;
select public.gcal_state_create(tests.user_id('a1@test'), 'state-one', 'verifier-one');
select tests.ok((public.gcal_state_consume('state-one') ->> 'code_verifier') = 'verifier-one', 'state returns its PKCE verifier');
select tests.throws($$select public.gcal_state_consume('state-one')$$, 'state is single-use', 'BAD_STATE');
select public.gcal_state_create(tests.user_id('a1@test'), 'state-two', 'v2');
reset role; update public.google_oauth_states set expires_at = now() - interval '1 second'; set role service_role;
select tests.throws($$select public.gcal_state_consume('state-two')$$, 'expired state rejected', 'BAD_STATE');
select tests.throws($$select public.gcal_state_create(tests.user_id('c@test'), 's', 'v')$$, 'only couple members can connect', 'NO_COUPLE');

select public.gcal_save_connection(tests.user_id('a1@test'), 'a1@gmail.com', array['scope'], 'v1.enc-access', now() + interval '1 hour', 'v1.enc-refresh',
  '[{"id": "a1@gmail.com", "summary": "Me", "primary": true}, {"id": "work", "summary": "Work", "primary": false}]');
select tests.ok((public.gcal_get(tests.user_id('a1@test')) ->> 'share_with_partner')::boolean = false, 'sharing off by default');
select tests.ok((select string_agg(calendar_id || ':' || selected, ',' order by calendar_id) from public.google_calendars where user_id = tests.user_id('a1@test'))
                = 'a1@gmail.com:true,work:false', 'primary shown, others hidden by default');
select tests.throws($$select public.gcal_update_settings(tests.user_id('a1@test'), null, '[{"calendar_id": "work", "share_mode": "everything"}]')$$,
                    'unknown share mode rejected', 'BAD_MODE');

select public.gcal_cache_put(tests.user_id('a1@test'), 'a1@gmail.com', '2026-12-01', '2026-12-08', '[{"title": "x"}]');
select public.gcal_cache_put(tests.user_id('a1@test'), 'work', '2026-12-01', '2026-12-08', '[{"title": "y"}]');
select tests.ok((select count(*) from public.google_event_cache where calendar_id = 'work') = 0, 'events of a hidden calendar are never cached');
select tests.ok(public.gcal_cache_get(tests.user_id('a1@test'), 'a1@gmail.com', '2026-12-01', '2026-12-08', 300) is not null, 'cache hit');
select tests.ok(public.gcal_cache_get(tests.user_id('a1@test'), 'a1@gmail.com', '2026-12-01', '2026-12-08', 0) is null, 'stale cache ignored');
select public.gcal_update_settings(tests.user_id('a1@test'), true, '[{"calendar_id": "a1@gmail.com", "selected": false}]');
select tests.ok((select count(*) from public.google_event_cache where user_id = tests.user_id('a1@test')) = 0, 'hiding a calendar deletes its cache');

select public.gcal_update_settings(tests.user_id('a1@test'), null, '[{"calendar_id": "a1@gmail.com", "selected": true, "share_mode": "details"}]');
select public.gcal_cache_put(tests.user_id('a1@test'), 'a1@gmail.com', '2026-12-01', '2026-12-08', '[]');
select public.gcal_mark_revoked(tests.user_id('a1@test'));
select tests.ok((select status = 'needs_reconnect' and access_token_enc is null and refresh_token_enc is null
                   from public.google_connections where user_id = tests.user_id('a1@test')), 'revocation wipes tokens');
select tests.ok((select count(*) from public.google_event_cache where user_id = tests.user_id('a1@test')) = 0, 'revocation wipes cache');

select public.gcal_save_connection(tests.user_id('a1@test'), 'a1@gmail.com', array['scope'], 'v1.new', now() + interval '1 hour', null,
  '[{"id": "a1@gmail.com", "summary": "Me", "primary": true}]');
select tests.ok((select share_mode from public.google_calendars where user_id = tests.user_id('a1@test') and calendar_id = 'a1@gmail.com') = 'details',
                'reconnecting keeps calendar settings');
select tests.ok(not exists (select 1 from public.google_calendars where user_id = tests.user_id('a1@test') and calendar_id = 'work'),
                'calendars no longer in Google are removed');

select public.gcal_cache_put(tests.user_id('a1@test'), 'a1@gmail.com', '2026-12-01', '2026-12-08', '[]');
select tests.ok((public.gcal_disconnect(tests.user_id('a1@test')) ->> 'access_token_enc') = 'v1.new', 'disconnect returns the token to revoke');
select tests.ok(not exists (select 1 from public.google_connections where user_id = tests.user_id('a1@test'))
                and not exists (select 1 from public.google_calendars where user_id = tests.user_id('a1@test'))
                and not exists (select 1 from public.google_event_cache where user_id = tests.user_id('a1@test')), 'disconnect removes everything');

select tests.ok((public.gcal_context(tests.user_id('a1@test')) ->> 'partner_id')::uuid = tests.user_id('a2@test'), 'context names the partner');
select tests.ok(public.gcal_context(tests.user_id('c@test')) is null, 'no context outside a couple');

reset role; select tests.clear_claims();
\echo 'PASS: phase 5 calendar tables server-only, single-use expiring OAuth state, cache rules, revocation and disconnect wipe'
