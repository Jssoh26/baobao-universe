-- Phase 1 tests: couple pairing, legacy preservation, RLS and storage
-- policies, with two separate couples (A and B) and one outsider (C).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (email) values
  ('a1@test'), ('a2@test'), ('b1@test'), ('b2@test'), ('c@test');

-- ---------------------------------------------------------------- legacy
reset role; select tests.clear_claims();
select tests.ok((select count(*) from public.songs) = 2, 'legacy songs preserved');
select tests.ok((select count(*) from public.diary_entries) = 3, 'legacy diary entries preserved');
select tests.ok((select count(*) from public.diary_entries where is_shared and author_id is null) = 3,
                'legacy diary entries stay shared with unknown author');
select tests.ok((select count(*) from public.memories) = 1 and (select count(*) from public.monthly_videos) = 1,
                'legacy memories and videos preserved');
select tests.ok(not exists (select 1 from pg_policies where schemaname = 'public'
                             and tablename = 'songs' and policyname like 'Enable%'),
                'old permissive song policies removed');
select tests.ok(not exists (select 1 from pg_policies where schemaname = 'storage'
                             and policyname in ('anon upload memory images', 'everything everywhere')),
                'legacy storage write / unrestricted policies removed');
select tests.ok(exists (select 1 from pg_policies where schemaname = 'storage'
                         and policyname = 'public read memory images'),
                'legacy public-bucket read policy kept');

-- ---------------------------------------------------------------- anon
select tests.act_as(null);
select tests.throws('select * from public.songs', 'anon cannot read songs', 'permission denied');
select tests.throws('select * from public.diary_entries', 'anon cannot read diary', 'permission denied');
select tests.throws($$insert into public.memories (image_url) values ('x')$$, 'anon cannot add memories', 'permission denied');
select tests.throws($$select public.create_couple('x', 'UTC', 'x')$$, 'anon cannot call create_couple', 'permission denied');
select tests.throws($$select public.admin_assign_legacy_content(gen_random_uuid())$$, 'anon cannot assign legacy content', 'permission denied');
select tests.ok(tests.affected($$insert into storage.objects (bucket_id, name) select 'memory-images', 'uploads/evil.jpg' where false$$) = 0
                , 'sanity: affected() helper works as anon');
select tests.throws($$insert into storage.objects (bucket_id, name) values ('memory-images', 'uploads/evil.jpg')$$,
                    'anon can no longer upload to legacy bucket', 'row-level security');
select tests.throws($$insert into storage.objects (bucket_id, name) values ('couple-media', 'x/evil.jpg')$$,
                    'anon cannot upload to couple-media', 'row-level security');

-- ------------------------------------------------------- authenticated, no couple
reset role; select tests.clear_claims(); select tests.act_as('c@test');
select tests.ok((select count(*) from public.songs) = 0, 'signed-in user without a couple sees no legacy songs');
select tests.ok((select count(*) from public.diary_entries) = 0, 'signed-in user without a couple sees no legacy diary');
select tests.ok((select public.get_my_space() ->> 'couple') is null, 'get_my_space: no couple yet');
select tests.throws($$select * from public.create_couple_invite()$$, 'cannot invite without a couple', 'Create or join');
select tests.throws($$insert into public.songs (title, youtube_url, lyrics) values ('t','u','l')$$,
                    'cannot add songs without a couple', 'row-level security');
select tests.throws($$select public.admin_assign_legacy_content(gen_random_uuid())$$,
                    'authenticated cannot assign legacy content', 'permission denied');
select tests.throws($$insert into public.couple_members (couple_id, user_id) values (gen_random_uuid(), auth.uid())$$,
                    'cannot insert membership directly', 'permission denied');

-- ---------------------------------------------------------------- couple A
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.throws($$select public.create_couple('A', 'Mars/Olympus', 'Alice')$$, 'invalid timezone rejected', 'Unknown timezone');
create temporary table ids (k text primary key, v text);
grant all on ids to authenticated;
insert into ids select 'coupleA', public.create_couple('Baobao Universe', 'Asia/Singapore', 'Alice', '2026-02-06');
select tests.ok((select (public.get_my_space() -> 'couple' ->> 'id')) = (select v from ids where k = 'coupleA'),
                'a1 created couple A');
select tests.throws($$select public.create_couple('again', 'UTC', 'Alice')$$, 'one couple space per person', 'already in a couple');

insert into ids select 'inviteA1', token from public.create_couple_invite(72);
insert into ids select 'inviteA2', token from public.create_couple_invite(72);
select tests.ok((select count(*) from public.couple_invites where revoked_at is null and used_at is null) = 1,
                'creating a new invite revokes the previous one');
select tests.throws($$select token_hash from public.couple_invites$$, 'invite token hashes are not readable', 'permission denied');

-- ---------------------------------------------------------------- couple B
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
insert into ids select 'coupleB', public.create_couple('Couple B', 'America/New_York', 'Bea');
insert into ids select 'inviteB', token from public.create_couple_invite(72);
select tests.throws(format($$select public.accept_couple_invite(%L, 'Bea')$$, (select v from ids where k = 'inviteA2')),
                    'member of B cannot join A', 'already in a couple');
select tests.ok((select count(*) from public.couples) = 1, 'b1 sees only couple B');
select tests.ok((select count(*) from public.couple_invites) = 1, 'b1 sees only couple B invites');

-- ------------------------------------------------------------- joining A
reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.throws(format($$select public.accept_couple_invite(%L, 'Andy')$$, (select v from ids where k = 'inviteA1')),
                    'revoked invite rejected', 'not valid');
select tests.throws($$select public.accept_couple_invite('not-a-real-token-but-long-enough', 'Andy')$$,
                    'unknown invite rejected', 'not valid');
select tests.ok(public.accept_couple_invite((select v from ids where k = 'inviteA2'), 'Andy')::text
                = (select v from ids where k = 'coupleA'), 'a2 joins couple A with invite');
select tests.ok(jsonb_array_length(public.get_my_space() -> 'members') = 2, 'couple A has two members');

reset role; select tests.clear_claims(); select tests.act_as('c@test');
select tests.throws(format($$select public.accept_couple_invite(%L, 'Cat')$$, (select v from ids where k = 'inviteA2')),
                    'used invite cannot be reused', 'already been used');

reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.throws($$select * from public.create_couple_invite()$$, 'full couple cannot create more invites', 'already has two');

-- expired invite
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
insert into ids select 'inviteBexp', token from public.create_couple_invite(1);
reset role; select tests.clear_claims();
update public.couple_invites set expires_at = now() - interval '1 minute'
 where token_hash = extensions.digest((select v from ids where k = 'inviteBexp'), 'sha256');
select tests.act_as('c@test');
select tests.throws(format($$select public.accept_couple_invite(%L, 'Cat')$$, (select v from ids where k = 'inviteBexp')),
                    'expired invite rejected', 'expired');
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
insert into ids select 'inviteB2', token from public.create_couple_invite(72);
reset role; select tests.clear_claims(); select tests.act_as('b2@test');
select public.accept_couple_invite((select v from ids where k = 'inviteB2'), 'Ben');

-- ---------------------------------------------------------------- profiles
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok((select count(*) from public.profiles) = 2, 'a1 sees own and partner profile only');
select tests.ok(tests.affected($$update public.profiles set display_name = 'x' where id <> auth.uid()$$) = 0,
                'a1 cannot edit partner profile');
select tests.ok((select display_name from public.profiles where id = tests.user_id('a2@test')) = 'Andy',
                'partner profile untouched');
select tests.throws($$update public.couples set timezone = 'Nowhere/Land'$$, 'couple timezone validated', 'Unknown timezone');
select tests.ok(tests.affected($$update public.couples set timezone = 'Asia/Tokyo'$$) = 1, 'member can update couple settings');
select tests.throws($$update public.couples set created_by = null$$, 'couples.created_by is not writable', 'permission denied');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok(tests.affected(format($$update public.couples set name = 'hijack' where id = %L$$, (select v from ids where k = 'coupleA'))) = 0,
                'b1 cannot update couple A');

-- ------------------------------------------------------- legacy assignment
reset role; select tests.clear_claims();
select tests.ok((select unassigned_rows from public.admin_assign_legacy_content((select v::uuid from ids where k = 'coupleA'))
                  where content = 'diary_entries') = 3, 'dry run reports legacy diary rows');
select tests.ok((select count(*) from public.songs where couple_id is null) = 2, 'dry run changes nothing');
select tests.throws(format($$select * from public.admin_assign_legacy_content(%L, %L, false)$$,
                    (select v from ids where k = 'coupleA'), tests.user_id('b1@test')),
                    'diary author must belong to the couple', 'not a member');
select * from public.admin_assign_legacy_content((select v::uuid from ids where k = 'coupleA'), null, false);
select tests.ok((select count(*) from public.songs where couple_id is null) = 0, 'legacy songs assigned');
select tests.ok((select count(*) from public.diary_entries where author_id is null and is_shared) = 3,
                'legacy diary keeps unknown author and stays shared');

reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok((select count(*) from public.songs) = 2 and (select count(*) from public.memories) = 1
                and (select count(*) from public.monthly_videos) = 1 and (select count(*) from public.diary_entries) = 3,
                'couple A partner sees all legacy content');
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok((select count(*) from public.songs) = 0 and (select count(*) from public.diary_entries) = 0
                and (select count(*) from public.memories) = 0, 'couple B sees none of couple A content');

-- -------------------------------------------------------------- shared content
reset role; select tests.clear_claims(); select tests.act_as('b1@test');
insert into public.songs (title, youtube_url, lyrics) values ('B song', 'u', 'l');
select tests.ok((select couple_id::text from public.songs) = (select v from ids where k = 'coupleB')
                and (select created_by from public.songs) = auth.uid(), 'insert scoped to own couple and owner');
select tests.throws(format($$insert into public.songs (title, youtube_url, lyrics, couple_id) values ('x','u','l',%L)$$,
                    (select v from ids where k = 'coupleA')), 'cannot insert into another couple', 'row-level security');
select tests.ok(tests.affected($$update public.songs set title = 'pwned' where title = 'Baobao''s Universe'$$) = 0,
                'cannot edit another couple''s song');
select tests.ok(tests.affected($$delete from public.memories$$) = 0, 'cannot delete another couple''s memories');

reset role; select tests.clear_claims(); select tests.act_as('b2@test');
select tests.ok(tests.affected($$update public.songs set title = 'B song (edited)'$$) = 1, 'partner can edit shared song');
select tests.ok(tests.affected(format($$update public.songs set couple_id = %L$$, (select v from ids where k = 'coupleA'))) = 1
                and (select couple_id::text from public.songs) = (select v from ids where k = 'coupleB'),
                'couple_id is immutable on update');
select tests.ok((select created_by from public.songs) = tests.user_id('b1@test'), 'created_by is immutable');

reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok((select count(*) from public.songs where title like 'B song%') = 0, 'couple A cannot see couple B song');

-- -------------------------------------------------------------- diary privacy
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
insert into public.diary_entries (entry_date, feeling, note) values ('2026-12-01', '😊 Happy', 'private thoughts');
insert into public.diary_entries (entry_date, feeling, note, is_shared, author_id)
  values ('2026-12-02', '🥰 Loved', 'for you', true, tests.user_id('a2@test'));
select tests.ok((select author_id from public.diary_entries where note = 'for you') = auth.uid(),
                'author_id is forced to the signed-in user');
select tests.ok((select is_shared from public.diary_entries where note = 'private thoughts') = false,
                'new diary entries are private by default');

reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok(not exists (select 1 from public.diary_entries where note = 'private thoughts'),
                'partner cannot see private entry');
select tests.ok(exists (select 1 from public.diary_entries where note = 'for you'), 'partner sees shared entry');
select tests.ok(tests.affected($$update public.diary_entries set note = 'edited' where note = 'for you'$$) = 0,
                'partner cannot edit shared entry');
select tests.ok(tests.affected($$delete from public.diary_entries where note = 'for you'$$) = 0,
                'partner cannot delete shared entry');
select tests.ok(tests.affected($$update public.diary_entries set note = 'Day one!' where note = 'Day one'$$) = 1,
                'either partner can edit legacy (unknown-author) entry');

reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok(tests.affected($$update public.diary_entries set is_shared = true where note = 'private thoughts'$$) = 1,
                'author can share own entry');
reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok(exists (select 1 from public.diary_entries where note = 'private thoughts'), 'partner sees entry after sharing');
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok(tests.affected($$update public.diary_entries set author_id = null where note = 'for you'$$) = 1
                and (select author_id from public.diary_entries where note = 'for you') = auth.uid(),
                'author cannot disown an entry to make it editable by partner');
select tests.ok(tests.affected($$delete from public.diary_entries where note = 'for you'$$) = 1, 'author can delete own entry');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok(not exists (select 1 from public.diary_entries where note in ('private thoughts', 'Day one!')),
                'other couple never sees couple A diary');

-- ------------------------------------------------------------------ storage
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok(tests.affected(format($$insert into storage.objects (bucket_id, name) values ('couple-media', %L)$$,
                (select v from ids where k = 'coupleA') || '/memories/one.jpg')) = 1, 'member uploads to own couple folder');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('couple-media', %L)$$,
                    (select v from ids where k = 'coupleB') || '/memories/x.jpg'),
                    'member cannot upload to another couple folder', 'row-level security');
select tests.throws($$insert into storage.objects (bucket_id, name) values ('couple-media', 'no-folder.jpg')$$,
                    'path without couple folder rejected', 'row-level security');
select tests.throws($$insert into storage.objects (bucket_id, name) values ('couple-media', 'not-a-uuid/x.jpg')$$,
                    'non-uuid folder rejected', 'row-level security');

reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok((select count(*) from storage.objects where bucket_id = 'couple-media') = 1, 'partner can read couple media');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok((select count(*) from storage.objects where bucket_id = 'couple-media') = 0, 'other couple cannot list couple A media');
select tests.ok(tests.affected($$delete from storage.objects where bucket_id = 'couple-media'$$) = 0,
                'other couple cannot delete couple A media');

reset role; select tests.clear_claims(); select tests.act_as('c@test');
select tests.ok((select count(*) from storage.objects where bucket_id = 'couple-media') = 0, 'outsider cannot list couple media');

reset role; select tests.clear_claims();
select tests.ok((select public from storage.buckets where id = 'couple-media') = false, 'couple-media bucket is private');
\echo 'PASS: phase 1 couple spaces, legacy preservation, RLS and storage policies'
