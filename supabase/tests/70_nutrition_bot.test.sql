-- The food (nutrition) Telegram bot: consent-based linking, actors, drafts
-- that only their sender can confirm, rate limits, privacy.
-- Runs after 60_health (couples A and B exist; a1 has a health profile).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
create temporary table nb_codes (k text primary key, v text);
grant all on nb_codes to authenticated;

-- ------------------------------------------------------------ website side
select tests.act_as('a1@test');
select tests.ok(not (public.my_food_bot_status() ->> 'linked')::boolean, 'not linked by default');
select tests.throws($$select public.create_food_bot_code('nutrition', false)$$, 'code needs consent', 'agree');
select tests.throws($$select public.create_food_bot_code('account', true)$$, 'unknown purpose refused', 'Unknown');
insert into nb_codes select 'a1_old', public.create_food_bot_code('nutrition', true) ->> 'code';
insert into nb_codes select 'a1', public.create_food_bot_code('nutrition', true) ->> 'code';
insert into nb_codes select 'a1_group', public.create_food_bot_code('nutrition_group', true) ->> 'code';
select tests.throws($$select * from public.nutrition_link_codes$$, 'codes not readable', 'permission denied');
select tests.throws($$select public.nb_link_account('X', 1, null, null)$$, 'bot functions not callable by users', 'permission denied');
select tests.act_as('a2@test');
insert into nb_codes select 'a2', public.create_food_bot_code('nutrition', true) ->> 'code';
select tests.act_as('b1@test');
insert into nb_codes select 'b1', public.create_food_bot_code('nutrition', true) ->> 'code';
select tests.act_as(null);
select tests.throws($$select public.create_food_bot_code('nutrition', true)$$, 'anon cannot make codes', 'permission denied');
reset role; select tests.clear_claims();

-- ------------------------------------------------------------ linking (service role)
select tests.throws($$select public.nb_actor(9001, 9001, 'private')$$, 'unlinked person refused', 'NOT_LINKED');
select tests.throws(format($$select public.nb_link_account(%L, 9001, 'a1', 'A')$$, (select v from nb_codes where k = 'a1_old')),
  'an older code is cancelled by a newer one', 'BAD_CODE');
select tests.ok((public.nb_link_account(lower((select v from nb_codes where k = 'a1')), 9001, 'a1', 'A') ->> 'user_id')::uuid
  = tests.user_id('a1@test'), 'code links the account (case-insensitive)');
select tests.throws(format($$select public.nb_link_account(%L, 9001, 'a1', 'A')$$, (select v from nb_codes where k = 'a1')),
  'a code works once', 'BAD_CODE');
select tests.throws(format($$select public.nb_link_account(%L, 9001, 'x', 'X')$$, (select v from nb_codes where k = 'a2')),
  'one Telegram account cannot be two people', 'TAKEN');
select null from public.nb_link_account((select v from nb_codes where k = 'a2'), 9002, 'a2', 'B');
select null from public.nb_link_account((select v from nb_codes where k = 'b1'), 9101, 'b1', 'C');
select tests.ok(not exists (select 1 from public.telegram_accounts where telegram_user_id in (9001, 9002)),
  'the exercise bot link is separate');

select tests.ok(public.nb_actor(9001, 9001, 'private') ->> 'chat_kind' = 'dm', 'linked person in own DM');
select tests.throws($$select public.nb_actor(9001, 9002, 'private')$$, 'someone else''s DM refused', 'WRONG_CHAT');
select tests.throws($$select public.nb_actor(9001, -500, 'supergroup')$$, 'unlinked group refused', 'WRONG_CHAT');
select tests.throws(format($$select public.nb_link_group(%L, 9002, -500, 'Us')$$, (select v from nb_codes where k = 'a1_group')),
  'only the code''s maker can link the group', 'NOT_YOURS');
select tests.ok(public.nb_link_group((select v from nb_codes where k = 'a1_group'), 9001, -500, 'Us') ? 'couple_name',
  'group linked');
select tests.ok(public.nb_actor(9002, -500, 'group') ->> 'chat_kind' = 'group', 'partner can use the couple group');
select tests.throws($$select public.nb_actor(9101, -500, 'supergroup')$$, 'other couple refused in our group', 'WRONG_CHAT');
select null from public.nb_group_migrated(-500, -100500);
select tests.ok(public.nb_actor(9001, -100500, 'supergroup') ->> 'chat_kind' = 'group', 'group upgrade to supergroup followed');

-- ------------------------------------------------------------ update de-duplication
select tests.ok(public.nb_claim_update(77), 'first claim wins');
select tests.ok(not public.nb_claim_update(77), 'a retried update is not processed twice');
select null from public.nb_finish_update(77, false);
select tests.ok(public.nb_claim_update(77), 'a failed update can be retried');
select null from public.nb_finish_update(77, true);
select tests.ok(not public.nb_claim_update(77), 'a finished update stays done');

-- ------------------------------------------------------------ drafts
create temporary table nb_ids (k text primary key, v uuid);
insert into nb_ids select 'd1', (public.nb_create_draft(9001, 9001, 'private', 10, 'photo:9001:10', 'photo', 'FILE1', 'lunch!',
  '[{"name":"Chicken rice","portion":"1 plate","calories":600,"protein_g":30,"confidence":"medium"},
    {"name":"Iced tea","calories":90,"sugar_g":20}]', 'lunch', 'medium', 'Sauce amount guessed', now()) ->> 'id')::uuid;
select tests.ok(public.nb_create_draft(9001, 9001, 'private', 10, 'photo:9001:10', 'photo', 'FILE1', null,
  '[{"name":"x","calories":1}]', null, null, null, now()) ->> 'duplicate' = 'true', 'same photo twice makes one draft');
select tests.ok(public._food_day_totals(tests.user_id('a1@test'), public.couple_today(public._user_couple(tests.user_id('a1@test'))))
  is not distinct from (select public._food_day_totals(tests.user_id('a1@test'), public.couple_today(public._user_couple(tests.user_id('a1@test')))))
  and not exists (select 1 from public.food_entries where idempotency_key = 'nb:' || (select v from nb_ids where k = 'd1')),
  'an estimate is not saved until confirmed');
select tests.throws($$select public.nb_create_draft(9001, 9001, 'private', 11, 'photo:9001:11', 'photo', null, null,
  '[{"name":"Bad","calories":-5}]', null, null, null, now())$$, 'AI numbers are validated server-side', 'Calories');
select tests.throws(format($$select public.nb_get_draft(%L, 9002)$$, (select v from nb_ids where k = 'd1')),
  'partner cannot see my draft', 'NOT_YOURS');
select tests.throws(format($$select public.nb_confirm_draft(%L, 9002)$$, (select v from nb_ids where k = 'd1')),
  'partner cannot confirm my draft', 'NOT_YOURS');
select tests.throws(format($$select public.nb_discard_draft(%L, 9101)$$, (select v from nb_ids where k = 'd1')),
  'outsider cannot discard my draft', 'NOT_YOURS');
select tests.ok((public.nb_update_draft((select v from nb_ids where k = 'd1'), 9001,
  '[{"name":"Chicken rice","portion":"1 plate","calories":450,"protein_g":30}]', 'high', 'Edited') ->> 'calories')::int = 450,
  'owner can edit the estimate');
select tests.ok((public.nb_confirm_draft((select v from nb_ids where k = 'd1'), 9001) -> 'entry' ->> 'calories')::int = 450,
  'confirm saves the edited meal');
select tests.ok(public.nb_confirm_draft((select v from nb_ids where k = 'd1'), 9001) ->> 'duplicate' = 'true',
  'double-tapping Confirm saves once');
select tests.ok((select count(*) from public.food_entries where idempotency_key = 'nb:' || (select v from nb_ids where k = 'd1')) = 1,
  'exactly one entry');
select tests.ok((select source = 'telegram' and ai_estimated and confidence = 'high' from public.food_entries
                  where idempotency_key = 'nb:' || (select v from nb_ids where k = 'd1')), 'entry marked as an AI estimate from Telegram');
select tests.ok((select file_id is null from public.food_drafts where id = (select v from nb_ids where k = 'd1')),
  'photo pointer dropped once confirmed');

-- Discard, then a group draft by the partner.
insert into nb_ids select 'd2', (public.nb_create_draft(9002, -100500, 'supergroup', 20, 'photo:-100500:20', 'photo', 'FILE2', null,
  '[{"name":"Laksa","calories":550}]', 'dinner', 'low', null, now()) ->> 'id')::uuid;
select tests.ok((select user_id from public.food_drafts where id = (select v from nb_ids where k = 'd2')) = tests.user_id('a2@test'),
  'group photo attributed to the sender, not the group');
select tests.throws(format($$select public.nb_confirm_draft(%L, 9001)$$, (select v from nb_ids where k = 'd2')),
  'in a group, the partner cannot confirm for the sender', 'NOT_YOURS');
select tests.ok((public.nb_discard_draft((select v from nb_ids where k = 'd2'), 9002) ->> 'discarded')::boolean, 'sender can discard');
select tests.throws(format($$select public.nb_confirm_draft(%L, 9002)$$, (select v from nb_ids where k = 'd2')),
  'discarded draft cannot be confirmed', 'DECIDED');
select tests.ok((select items = '[]'::jsonb and file_id is null from public.food_drafts where id = (select v from nb_ids where k = 'd2')),
  'discarded draft keeps no food data or photo pointer');

-- Expired draft.
insert into nb_ids select 'd3', (public.nb_create_draft(9001, 9001, 'private', 30, 'photo:9001:30', 'photo', 'FILE3', null,
  '[{"name":"Toast","calories":200}]', null, 'high', null, now()) ->> 'id')::uuid;
update public.food_drafts set expires_at = now() - interval '1 minute' where id = (select v from nb_ids where k = 'd3');
select tests.throws(format($$select public.nb_confirm_draft(%L, 9001)$$, (select v from nb_ids where k = 'd3')),
  'expired estimate cannot be confirmed', 'GONE');

-- Re-estimating an existing meal (/edit with a photo) replaces its items.
insert into nb_ids select 'e1', (select entry_id from public.food_drafts where id = (select v from nb_ids where k = 'd1'));
select tests.throws(format($$select public.nb_create_draft(9002, 9002, 'private', 40, 'edit:9002:40', 'text', null, null,
  '[{"name":"x","calories":1}]', null, null, null, now(), %L)$$, (select v from nb_ids where k = 'e1')),
  'cannot re-estimate the partner''s meal', 'NOT_YOURS');
insert into nb_ids select 'd4', (public.nb_create_draft(9001, 9001, 'private', 41, 'edit:9001:41', 'text', null, null,
  '[{"name":"Chicken rice (less rice)","calories":380}]', null, 'medium', null, now(), (select v from nb_ids where k = 'e1')) ->> 'id')::uuid;
select null from public.nb_confirm_draft((select v from nb_ids where k = 'd4'), 9001);
select tests.ok((public._food_entry_json((select v from nb_ids where k = 'e1')) ->> 'calories')::int = 380,
  'edit replaced the meal''s items in place');

-- Manual numbers are saved directly and de-duplicated per message.
select tests.ok((public.nb_log_manual(9002, 9002, 'private', 50, '[{"name":"Banana","calories":105}]', 'snack', null, now())
  -> 'entry' ->> 'calories')::int = 105, 'typed numbers saved');
select tests.ok(public.nb_log_manual(9002, 9002, 'private', 50, '[{"name":"Banana","calories":105}]', 'snack', null, now())
  -> 'entry' ->> 'duplicate' = 'true', 'a retried message is saved once');

-- The bot only ever shows the sender's own numbers.
select tests.ok((public.nb_day(9002, -100500, 'supergroup') -> 'day' ->> 'user_id')::uuid = tests.user_id('a2@test'),
  'today in the group shows the sender''s own day');
select tests.ok(jsonb_array_length(public.nb_history(9001, 9001, 'private', 7) -> 'days') = 7, 'history has one row per day');
select tests.ok(not (public.nb_entries(9002, 9002, 'private')::text like '%Chicken%'), 'entry list is only the sender''s');
select tests.throws(format($$select public.nb_delete_entry(9002, %L)$$, (select v from nb_ids where k = 'e1')),
  'cannot remove the partner''s meal', 'NOT_YOURS');
select tests.ok((public.nb_delete_entry(9001, (select v from nb_ids where k = 'e1')) ->> 'removed')::boolean, 'can remove own meal');

-- ------------------------------------------------------------ rate limit
select tests.ok((select bool_and((public.nb_ai_allow(tests.user_id('b1@test')) ->> 'allowed')::boolean) from generate_series(1, 12)),
  '12 AI estimates an hour allowed');
select tests.ok(public.nb_ai_allow(tests.user_id('b1@test')) ->> 'reason' = 'hour', 'the 13th waits for the hour');
select tests.ok((public.nb_ai_allow(tests.user_id('a1@test')) ->> 'allowed')::boolean, 'limits are per person');

-- ------------------------------------------------------------ sessions
select null from public.nb_session_set(9001, 'await_food', '{"x":1}');
select tests.ok(public.nb_session_get(9001) ->> 'step' = 'await_food', 'session stored');
select null from public.nb_session_set(9001, null, null);
select tests.ok(public.nb_session_get(9001) is null, 'session cleared');

-- ------------------------------------------------------------ status, unlink, delete
select tests.act_as('a1@test');
select tests.ok((public.my_food_bot_status() ->> 'linked')::boolean and (public.my_food_bot_status() ->> 'group_linked')::boolean,
  'website shows linked + group');
select null from public.unlink_my_food_bot();
select tests.ok(not (public.my_food_bot_status() ->> 'linked')::boolean, 'unlink works');
reset role; select tests.clear_claims();
select tests.throws($$select public.nb_actor(9001, 9001, 'private')$$, 'unlinked account can no longer log', 'NOT_LINKED');
select tests.ok(not exists (select 1 from public.food_drafts where user_id = tests.user_id('a1@test') and status = 'pending'),
  'unlinking drops pending estimates');

select tests.act_as('b1@test');
select null from public.delete_my_health_data('DELETE');
reset role; select tests.clear_claims();
select tests.ok(not exists (select 1 from public.nutrition_ai_usage where user_id = tests.user_id('b1@test')),
  'deleting health data also removes AI usage records');
