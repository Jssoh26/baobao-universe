-- Phase 4 tests: uploaded tracks + storage isolation, background-music
-- preferences, one diary entry per person per day, sharing toggles, legacy
-- entries untouched. Couples A (a1, a2) and B (b1, b2) from phase 1.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

reset role; select tests.clear_claims();
create temporary table ids4 (k text primary key, v text);
grant all on ids4 to authenticated;
insert into ids4 select 'A', couple_id::text from public.couple_members where user_id = tests.user_id('a1@test');
insert into ids4 select 'B', couple_id::text from public.couple_members where user_id = tests.user_id('b1@test');

-- ---------------------------------------------------------------- legacy songs
select tests.ok((select count(*) from public.songs where youtube_id = 'abc12345678' and lyrics like 'line one%') = 1,
                'existing song and lyrics preserved');

-- ---------------------------------------------------------------- uploads
select tests.act_as('a1@test');
insert into storage.objects (bucket_id, name) values ('couple-media', (select v from ids4 where k = 'A') || '/music/track-1.mp3');
insert into public.songs (title, audio_path, audio_mime, audio_bytes)
values ('Cosmic Baobao (upload)', (select v from ids4 where k = 'A') || '/music/track-1.mp3', 'audio/mpeg', 5516637)
returning id::text as id \gset
insert into ids4 values ('trackA1', :'id');
select tests.ok((select lyrics is null and youtube_url is null from public.songs where id = (select v::uuid from ids4 where k = 'trackA1')),
                'uploaded track needs no YouTube link or lyrics');
insert into storage.objects (bucket_id, name) values ('couple-media', (select v from ids4 where k = 'A') || '/music/track-2.mp3');
insert into public.songs (title, lyrics, audio_path) values ('Lazy Baobao', 'la la', (select v from ids4 where k = 'A') || '/music/track-2.mp3')
returning id::text as id \gset
insert into ids4 values ('trackA2', :'id');
select tests.throws($$insert into public.songs (title) values ('nothing')$$, 'a song needs a link or a file', 'songs_has_source');
select tests.throws(format($$insert into public.songs (title, audio_path) values ('x', %L)$$, (select v from ids4 where k = 'B') || '/music/x.mp3'),
                    'a track cannot point into another couple''s folder', 'songs_audio_in_couple_folder');

reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok((select count(*) from storage.objects where name like '%/music/%') = 2, 'partner can read both uploaded files');
select tests.ok((select count(*) from public.songs where audio_path is not null) = 2, 'partner sees the uploaded tracks');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok((select count(*) from storage.objects where name like (select v from ids4 where k = 'A') || '/music/%') = 0,
                'second couple cannot see couple A audio objects (no signed URL possible)');
select tests.ok((select count(*) from public.songs where audio_path is not null) = 0, 'second couple cannot see couple A tracks');
select tests.ok(tests.affected(format($$delete from storage.objects where name = %L$$, (select v from ids4 where k = 'A') || '/music/track-1.mp3')) = 0,
                'second couple cannot delete couple A audio');
select tests.ok(tests.affected(format($$update storage.objects set name = name || '.x' where name = %L$$, (select v from ids4 where k = 'A') || '/music/track-1.mp3')) = 0,
                'second couple cannot replace couple A audio');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('couple-media', %L)$$, (select v from ids4 where k = 'A') || '/music/evil.mp3'),
                    'second couple cannot upload into couple A music folder', 'row-level security');

reset role; select tests.clear_claims(); select tests.act_as(null);
select tests.ok((select count(*) from storage.objects where name like '%/music/%') = 0, 'anon sees no audio objects (row-level security)');
reset role; select tests.clear_claims();
select tests.ok(exists (select 1 from storage.objects where name like '%/music/track-1.mp3'), 'file still there after the attempts');

-- ---------------------------------------------------------------- background music
select tests.act_as('a1@test');
select tests.ok((public.set_my_background_music('playlist', array[(select v::uuid from ids4 where k = 'trackA2'), (select v::uuid from ids4 where k = 'trackA1')]) ->> 'mode') = 'playlist',
                'a1 saves an ordered playlist');
select tests.ok((select track_ids[1]::text from public.music_preferences) = (select v from ids4 where k = 'trackA2'), 'playlist order kept');
select tests.throws(format($$select public.set_my_background_music('track', array[%L, %L]::uuid[])$$, (select v from ids4 where k = 'trackA1'), (select v from ids4 where k = 'trackA2')),
                    'single-track mode takes one track', 'exactly one');
select tests.throws($$select public.set_my_background_music('playlist', (select array_agg(id) from public.songs where audio_path is null))$$,
                    'YouTube-only songs cannot be background music', 'Only uploaded tracks');
select tests.throws($$select public.set_my_background_music('playlist', '{}')$$, 'empty playlist rejected', 'between 1 and 100');
select tests.throws($$insert into public.music_preferences (user_id, couple_id, mode) values (auth.uid(), public.current_couple_id(), 'track')$$,
                    'preferences only change through the function', 'permission denied');

reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select public.set_my_background_music('track', array[(select v::uuid from ids4 where k = 'trackA1')]);
select tests.ok((select count(*) from public.music_preferences) = 1 and (select mode from public.music_preferences) = 'track',
                'each partner has their own choice; partner sees only their own');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.throws(format($$select public.set_my_background_music('track', array[%L]::uuid[])$$, (select v from ids4 where k = 'trackA1')),
                    'second couple cannot use couple A tracks', 'Only uploaded tracks');
select tests.ok((select count(*) from public.music_preferences) = 0, 'second couple sees no preferences');

-- ---------------------------------------------------------------- diary
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
insert into public.diary_entries (entry_date, feeling, note, is_shared) values ('2026-12-10', '🥰 Loved', 'from a1', true);
select tests.throws($$insert into public.diary_entries (entry_date, feeling, note) values ('2026-12-10', '😊 Happy', 'second')$$,
                    'one entry per person per day', 'diary_one_entry_per_author_day');
select tests.throws($$insert into public.diary_entries (entry_date, note) values ('2026-12-11', 'no emotion')$$,
                    'new entries need an emotion', 'diary_authored_needs_emotion');
insert into public.diary_entries (entry_date, feeling) values ('2026-12-11', '😌 Peaceful');
select tests.ok((select note is null from public.diary_entries where entry_date = '2026-12-11'), 'text is optional');
select tests.ok((select is_shared from public.diary_entries where entry_date = '2026-12-11') = false, 'new entries are private by default');
select tests.throws($$update public.diary_entries set entry_date = '2026-12-10' where entry_date = '2026-12-11' and author_id = auth.uid()$$,
                    'moving an entry onto a day that already has mine is refused', 'diary_one_entry_per_author_day');

reset role; select tests.clear_claims(); select tests.act_as('a2@test');
insert into public.diary_entries (entry_date, feeling, note, is_shared) values ('2026-12-10', '😊 Happy', 'from a2', true);
select tests.ok((select count(*) from public.diary_entries where entry_date = '2026-12-10') = 2,
                'both partners'' shared entries for the same day are visible, each with an author');
select tests.ok((select count(distinct author_id) from public.diary_entries where entry_date = '2026-12-10') = 2, 'two different authors');
select tests.ok(tests.affected($$update public.diary_entries set is_shared = false where note = 'from a1'$$) = 0,
                'partner cannot change the author''s sharing');
select tests.ok(tests.affected($$delete from public.diary_entries where note = 'from a1'$$) = 0, 'partner cannot delete it');
select tests.ok(not exists (select 1 from public.diary_entries where entry_date = '2026-12-11'), 'partner cannot see a private entry');

reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok(tests.affected($$update public.diary_entries set is_shared = false where note = 'from a1'$$) = 1, 'author switches to private');
reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok((select count(*) from public.diary_entries where entry_date = '2026-12-10') = 1, 'partner now sees only their own entry that day');
reset role; select tests.clear_claims(); select tests.act_as('a1@test');
select tests.ok(tests.affected($$update public.diary_entries set is_shared = true where note = 'from a1'$$) = 1, 'author shares again');
reset role; select tests.clear_claims(); select tests.act_as('a2@test');
select tests.ok((select count(*) from public.diary_entries where entry_date = '2026-12-10') = 2, 'visible to the partner again');

reset role; select tests.clear_claims(); select tests.act_as('b1@test');
select tests.ok(not exists (select 1 from public.diary_entries where entry_date in ('2026-12-10', '2026-12-11')),
                'second couple sees none of couple A diary');
insert into public.diary_entries (entry_date, feeling) values ('2026-12-10', '🤩 Excited');
select tests.ok(true, 'second couple writes its own entry for the same date independently');

-- Legacy rules unchanged: unknown-author entries may share a date and stay shared/editable by both.
reset role; select tests.clear_claims();
select tests.ok((select count(*) from public.diary_entries where author_id is null and entry_date = '2026-03-06') = 2,
                'legacy entries on the same date are untouched');
select tests.act_as('a2@test');
select tests.ok(tests.affected($$update public.diary_entries set note = note where author_id is null and entry_date = '2026-03-06'$$) = 2,
                'legacy entries keep the phase 1 rule (both partners may edit)');

reset role; select tests.clear_claims();
\echo 'PASS: phase 4 uploads + audio isolation, background music preferences, one diary entry per person per day, sharing toggles, legacy untouched'
