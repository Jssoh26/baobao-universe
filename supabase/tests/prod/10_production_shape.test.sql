-- Production-shaped verification. Runs after:
--   baseline generated from the live schema export (synthetic rows only),
--   supabase/tests/prod/00_before_migrations.sql, and all migrations.
-- Checks: legacy content preserved, diary privacy kept, sign-up trigger works
-- with the new profile rules, invites and two-couple isolation, and how the
-- 28 legacy records are assigned to the first couple.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();

-- ---------------------------------------------------------------- preserved before assignment
select tests.ok((select count(*) from public.songs) = 21 and (select count(*) from public.memories) = 2
                and (select count(*) from public.monthly_videos) = 2 and (select count(*) from public.diary_entries) = 3,
                'all 28 legacy records still there (21 songs, 2 memories, 2 videos, 3 diary)');
select tests.ok(not exists (
  select 1 from snap.content s
   where s.tbl = 'diary_entries' and not exists (
     select 1 from public.diary_entries d
      where d.id = s.id and d.note is not distinct from s.row ->> 'note' and d.feeling = s.row ->> 'feeling'
        and d.entry_date::text = s.row ->> 'entry_date' and d.author_id is not distinct from (s.row ->> 'user_id')::uuid
        and d.visibility = s.row ->> 'visibility')),
  'every diary entry keeps its text, mood, date, author (user_id -> author_id) and visibility');
select tests.ok((select count(*) from public.diary_entries where is_shared) = 2
                and (select count(*) from public.diary_entries where not is_shared and note = 'LEGACY PRIVATE') = 1,
                'visibility mapped: public -> shared, private -> private');
select tests.throws($$update public.diary_entries set visibility = 'public'$$, 'visibility is now read-only (derived from is_shared)', 'can only be updated to DEFAULT');
select tests.ok((select count(*) from snap.objects) = 2 and (select count(*) from storage.objects where bucket_id = 'memory-images') = 2,
                'both memory-images files still there');
select tests.ok(to_regclass('public.pairing_requests') is not null and (select count(*) from public.pairing_requests) = 0,
                'unused pairing_requests table left untouched');

-- ---------------------------------------------------------------- anonymous access closed
select tests.act_as(null);
select tests.throws($$select * from public.diary_entries$$, 'anon can no longer read the diary', 'permission denied');
select tests.throws($$delete from public.diary_entries$$, 'anon can no longer delete diary entries', 'permission denied');
select tests.throws($$select * from public.songs$$, 'anon can no longer read songs', 'permission denied');
select tests.throws($$insert into storage.objects (bucket_id, name) values ('memory-images', 'uploads/x.jpg')$$,
                    'anon can no longer upload memory images', 'row-level security');
select tests.throws($$select * from public.profiles$$, 'anon cannot read profiles', 'permission denied');

-- ---------------------------------------------------------------- sign-up through the existing trigger
reset role; select tests.clear_claims();
insert into auth.users (email, raw_user_meta_data) values
  ('pia@example.test', '{}'),                                  -- no name: trigger inserts ''
  ('pete@example.test', '{"display_name": "   "}'),            -- blank name
  ('quinn@example.test', jsonb_build_object('display_name', repeat('Q', 60))),  -- too long
  ('quill@example.test', '{"display_name": "Quill"}'),
  ('rae@example.test', '{}');
select tests.ok((select count(*) from public.profiles) = 5, 'the existing sign-up trigger created a profile for every new account');
select tests.ok((select count(*) from public.profiles where display_name is null) = 3, 'blank names stored as "not set yet" instead of failing sign-up');
select tests.ok((select display_name from public.profiles where email = 'quinn@example.test') = repeat('Q', 40), 'long names trimmed to 40 characters');
select tests.ok((select display_name from public.profiles where email = 'quill@example.test') = 'Quill', 'given names kept');

-- ---------------------------------------------------------------- couples, invites, isolation
select tests.act_as('pia@example.test');
create temporary table ids (k text primary key, v text);
grant all on ids to authenticated;
select tests.throws($$select public.create_couple('Baobao Universe', 'Asia/Singapore', '  ')$$, 'a name is required when creating a space', 'enter your name');
insert into ids select 'A', public.create_couple('Baobao Universe', 'Asia/Singapore', 'Pia', '2026-02-06');
insert into ids select 'inviteA', token from public.create_couple_invite(72);
reset role; select tests.clear_claims(); select tests.act_as('pete@example.test');
select tests.ok(public.accept_couple_invite((select v from ids where k = 'inviteA'), 'Pete')::text = (select v from ids where k = 'A'), 'partner joins with the invite link');
reset role; select tests.clear_claims(); select tests.act_as('quinn@example.test');
select tests.throws(format($$select public.accept_couple_invite(%L, 'Quinn')$$, (select v from ids where k = 'inviteA')), 'invite links are single-use', 'already been used');
insert into ids select 'B', public.create_couple('Other', 'UTC', 'Quinn');
insert into ids select 'inviteB', token from public.create_couple_invite(72);
reset role; select tests.clear_claims(); select tests.act_as('quill@example.test');
select public.accept_couple_invite((select v from ids where k = 'inviteB'), 'Quill');

reset role; select tests.clear_claims();
select tests.ok((select count(*) from public.couples) = 2 and (select count(*) from public.couple_members) = 4, 'two couples of two');
select tests.ok((select created_by from public.couples where id = (select v::uuid from ids where k = 'A')) = tests.user_id('pia@example.test'),
                'existing couples.created_by column used');

select tests.act_as('pete@example.test');
select tests.ok((select string_agg(display_name, ',' order by display_name) from public.profiles) = 'Pete,Pia', 'partners see each other''s names, not other couples''');
select tests.throws($$select email from public.profiles$$, 'partners cannot read the email column the sign-up trigger stores', 'permission denied');
select tests.ok((select count(*) from public.songs) = 0, 'legacy content not visible before it is assigned');
select tests.throws($$insert into public.pairing_requests (sender_id, receiver_id) values (auth.uid(), auth.uid())$$,
                    'pairing_requests stays closed (row-level security, no policies)', 'row-level security');

-- ---------------------------------------------------------------- assigning the 28 legacy records
reset role; select tests.clear_claims();
select tests.ok((select string_agg(content || '=' || unassigned_rows, ' ' order by content)
                   from public.admin_assign_legacy_content((select v::uuid from ids where k = 'A')))
                = 'diary_entries=3 diary_entries (private, author unknown)=1 memories=2 monthly_videos=2 songs=21',
                'dry run: 21 songs, 2 memories, 2 videos, 3 diary entries (1 private with unknown author)');
select tests.ok((select count(*) from public.songs where couple_id is null) = 21, 'dry run changed nothing');

create temporary table assigned as
  select * from public.admin_assign_legacy_content((select v::uuid from ids where k = 'A'), null, false);
select tests.ok((select sum(assigned_rows) from assigned where content not like '%private%') = 28, 'all 28 records assigned to the first couple');
select tests.ok((select count(*) from public.songs where couple_id is null) + (select count(*) from public.memories where couple_id is null)
                + (select count(*) from public.monthly_videos where couple_id is null) + (select count(*) from public.diary_entries where couple_id is null) = 0,
                'no unassigned records left');
select tests.ok((select count(*) from public.songs where created_by is not null) + (select count(*) from public.memories where created_by is not null)
                + (select count(*) from public.monthly_videos where created_by is not null) + (select count(*) from public.diary_entries where author_id is not null) = 0,
                'nobody is recorded as creator or author by the assignment');
select tests.ok(not exists (
  select 1 from snap.content s
   where s.tbl <> 'diary_entries' and not exists (
     select 1 from (select 'songs' tbl, id, to_jsonb(t) r from public.songs t
                    union all select 'memories', id, to_jsonb(t) from public.memories t
                    union all select 'monthly_videos', id, to_jsonb(t) from public.monthly_videos t) n
      where n.tbl = s.tbl and n.id = s.id
        and (n.r - 'couple_id' - 'audio_path' - 'audio_mime' - 'audio_bytes' - 'duration_seconds' - 'storage_path')
          = (s.row - 'couple_id'))),
  'songs, memories and videos are unchanged apart from their couple');

select tests.act_as('pia@example.test');
select tests.ok((select count(*) from public.songs) = 21 and (select count(*) from public.memories) = 2 and (select count(*) from public.monthly_videos) = 2,
                'first couple sees the legacy songs, memories and videos');
select tests.ok((select string_agg(left(note, 13), ',') from public.diary_entries) = 'LEGACY PUBLIC,LEGACY PUBLIC', 'Pia sees the two shared legacy entries');
select tests.ok(not exists (select 1 from public.diary_entries where note = 'LEGACY PRIVATE'), 'the private legacy entry is hidden (author unknown)');
select tests.ok(tests.affected($$update public.diary_entries set note = 'x' where note = 'LEGACY PRIVATE'$$) = 0, 'nobody can edit it');
select tests.ok(tests.affected($$delete from public.diary_entries where note = 'LEGACY PRIVATE'$$) = 0, 'nobody can delete it');
reset role; select tests.clear_claims(); select tests.act_as('pete@example.test');
select tests.ok((select count(*) from public.diary_entries) = 2 and not exists (select 1 from public.diary_entries where note = 'LEGACY PRIVATE'),
                'Pete sees the same two shared entries, not the private one');
reset role; select tests.clear_claims(); select tests.act_as('quinn@example.test');
select tests.ok((select count(*) from public.songs) + (select count(*) from public.diary_entries) + (select count(*) from public.memories) = 0,
                'the second couple sees none of it');
reset role; select tests.clear_claims(); select tests.act_as('rae@example.test');
select tests.ok((select count(*) from public.songs) + (select count(*) from public.diary_entries) = 0, 'someone without a couple sees none of it');

-- Once you say who wrote it, only that person sees it.
reset role; select tests.clear_claims();
update public.diary_entries set author_id = tests.user_id('pia@example.test') where note = 'LEGACY PRIVATE';
select tests.act_as('pia@example.test');
select tests.ok(exists (select 1 from public.diary_entries where note = 'LEGACY PRIVATE' and visibility = 'private'), 'after attribution, its author sees it, still private');
reset role; select tests.clear_claims(); select tests.act_as('pete@example.test');
select tests.ok(not exists (select 1 from public.diary_entries where note = 'LEGACY PRIVATE'), 'and the partner still does not');

-- ---------------------------------------------------------------- new content and account deletion
reset role; select tests.clear_claims(); select tests.act_as('pia@example.test');
insert into public.diary_entries (entry_date, feeling, note) values ('2026-12-20', '🥰 Loved', 'new private');
reset role; select tests.clear_claims(); select tests.act_as('pete@example.test');
select tests.ok(not exists (select 1 from public.diary_entries where note = 'new private'), 'new entries are private by default');
reset role; select tests.clear_claims(); select tests.act_as('quinn@example.test');
insert into public.songs (title, youtube_url, lyrics) values ('Quinn song', 'https://youtu.be/q', 'la');
reset role; select tests.clear_claims();
delete from auth.users where email = 'quinn@example.test';
select tests.ok((select created_by is null from public.songs where title = 'Quinn song'), 'deleting an account keeps its shared content (creator cleared, not blocked)');

reset role; select tests.clear_claims();
\echo 'PASS: production shape — 28 legacy records preserved and assigned, diary privacy kept, sign-up trigger compatible, invites and couple isolation, anonymous access closed'
