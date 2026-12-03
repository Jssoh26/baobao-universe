-- Phase 4 · Couple music library, per-person background music, and one
-- diary entry per person per day.
--
-- Music
--   * Existing songs (YouTube link + lyrics) are kept as they are.
--   * Uploaded tracks live in the private couple-media bucket under
--     <couple_id>/music/… (folder policies from 20261202090200 already limit
--     them to the two members); songs.audio_path points at the file.
--   * A song needs a YouTube link or an uploaded file; lyrics are optional.
--   * music_preferences: each person's own background-music choice (one track
--     or an ordered playlist of uploaded tracks). Volume/mute stay on the device.
--
-- Diary
--   * Each person may have at most one entry per day (authored entries only;
--     legacy entries with an unknown author keep their existing rules and may
--     still share a date).
--   * New authored entries need an emotion; text stays optional.
--   * Privacy, sharing and author-only editing are the Phase 1 policies.

-- ---------------------------------------------------------------- music

alter table public.songs alter column youtube_url drop not null;
alter table public.songs alter column lyrics drop not null;
alter table public.songs
  add column if not exists audio_path       text,
  add column if not exists audio_mime       text,
  add column if not exists audio_bytes      bigint,
  add column if not exists duration_seconds numeric;

alter table public.songs
  add constraint songs_has_source
  check (coalesce(btrim(youtube_url), '') <> '' or audio_path is not null) not valid;

-- An uploaded file must sit in this couple's own music folder.
alter table public.songs
  add constraint songs_audio_in_couple_folder
  check (audio_path is null or (couple_id is not null and audio_path like couple_id::text || '/music/%')) not valid;

create unique index if not exists songs_audio_path_key on public.songs (audio_path) where audio_path is not null;

create table public.music_preferences (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  couple_id  uuid not null references public.couples (id) on delete cascade,
  mode       text not null check (mode in ('track', 'playlist')),
  track_ids  uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.music_preferences enable row level security;
revoke all on public.music_preferences from anon, authenticated;
grant select on public.music_preferences to authenticated;
create policy "music_preferences: own" on public.music_preferences
  for select to authenticated using (user_id = auth.uid());

-- Saves my background music. Only uploaded tracks of my own couple qualify;
-- a single track is stored as mode 'track' with one id.
create or replace function public.set_my_background_music(p_mode text, p_track_ids uuid[])
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_ids uuid[] := coalesce(p_track_ids, '{}');
  v_valid integer;
  v_row public.music_preferences;
begin
  if p_mode not in ('track', 'playlist') then
    raise exception 'Choose a single track or a playlist.' using errcode = '22023';
  end if;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 100 then
    raise exception 'Choose between 1 and 100 tracks.' using errcode = '22023';
  end if;
  if p_mode = 'track' and cardinality(v_ids) <> 1 then
    raise exception 'Choose exactly one track.' using errcode = '22023';
  end if;
  if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
    raise exception 'A track appears twice in the playlist.' using errcode = '22023';
  end if;
  select count(*) into v_valid from public.songs s
   where s.id = any(v_ids) and s.couple_id = v_couple and s.audio_path is not null;
  if v_valid <> cardinality(v_ids) then
    raise exception 'Only uploaded tracks in your own library can be background music.' using errcode = '42501';
  end if;

  insert into public.music_preferences (user_id, couple_id, mode, track_ids)
  values (auth.uid(), v_couple, p_mode, v_ids)
  on conflict (user_id) do update
    set couple_id = excluded.couple_id, mode = excluded.mode, track_ids = excluded.track_ids, updated_at = now()
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.clear_my_background_music()
returns void
language sql security definer
set search_path = ''
as $$
  delete from public.music_preferences where user_id = auth.uid();
$$;

revoke execute on function public.set_my_background_music(text, uuid[]), public.clear_my_background_music()
  from public, anon, authenticated;
grant execute on function public.set_my_background_music(text, uuid[]), public.clear_my_background_music()
  to authenticated;

-- ---------------------------------------------------------------- diary

do $$
begin
  if exists (
    select 1 from public.diary_entries
     where author_id is not null
     group by couple_id, author_id, entry_date having count(*) > 1
  ) then
    raise exception 'Some people have more than one diary entry on the same day. Resolve those before applying this migration (see docs/PHASE-4.md).';
  end if;
end;
$$;

create unique index if not exists diary_one_entry_per_author_day
  on public.diary_entries (couple_id, author_id, entry_date)
  where author_id is not null;

alter table public.diary_entries
  add constraint diary_authored_needs_emotion
  check (author_id is null or coalesce(btrim(feeling), '') <> '') not valid;
