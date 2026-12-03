-- Legacy content tables, created ONLY where they don't exist yet.
--
-- Production already has all of these (this file is a no-op there: every
-- statement is "if not exists" / "on conflict do nothing"). It lets a brand
-- new database — a local `supabase start` stack, a future staging project —
-- be built from the migrations alone, in the same shape as production
-- (export of December 2026), so later migrations take the same path.

create table if not exists public.songs (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  youtube_url text not null,
  youtube_id  text,
  lyrics      text not null,
  created_at  timestamp default now()
);

create table if not exists public.diary_entries (
  id                     uuid primary key default gen_random_uuid(),
  entry_date             date not null,
  feeling                text not null,
  note                   text,
  additional_information text,
  is_special_day         boolean default false,
  special_day_type       text,
  created_at             timestamp default now(),
  user_id                uuid references auth.users (id) on delete cascade,
  visibility             text not null default 'public' check (visibility = any (array['public', 'private']))
);

create table if not exists public.memories (
  id          uuid primary key default gen_random_uuid(),
  image_url   text not null,
  caption     text,
  memory_date date,
  location    text,
  created_at  timestamp default now()
);

create table if not exists public.monthly_videos (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  description   text,
  month         integer,
  year          integer,
  drive_url     text not null,
  thumbnail_url text,
  created_at    timestamp default now()
);

insert into storage.buckets (id, name, public)
values ('memory-images', 'memory-images', true)
on conflict (id) do nothing;
