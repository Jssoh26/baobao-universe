-- Reconstruction of the CURRENT production schema, inferred from songs.sql
-- and the queries in script.js (the live schema could not be exported from
-- this environment). Includes the kind of wide-open policies a single-couple
-- site typically has, plus sample rows, so the migrations are tested against
-- realistic legacy data. NOT a migration.

create table public.songs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  youtube_url text not null,
  youtube_id text,
  lyrics text not null,
  created_at timestamp default now()
);

create table public.diary_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  feeling text,
  note text,
  additional_information text,
  is_special_day boolean default false,
  special_day_type text,
  created_at timestamptz default now()
);

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  image_url text not null,
  caption text,
  memory_date date,
  location text,
  created_at timestamptz default now()
);

create table public.monthly_videos (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  month int,
  year int,
  drive_url text not null,
  thumbnail_url text,
  created_at timestamptz default now()
);

alter table public.songs enable row level security;
alter table public.diary_entries enable row level security;
alter table public.memories enable row level security;
alter table public.monthly_videos enable row level security;

create policy "Enable read access for all users" on public.songs for select using (true);
create policy "Enable insert for all users" on public.songs for insert with check (true);
create policy "public all" on public.diary_entries for all using (true) with check (true);
create policy "public read" on public.memories for select using (true);
create policy "public insert" on public.memories for insert with check (true);
create policy "anon all videos" on public.monthly_videos for all to anon using (true) with check (true);

insert into storage.buckets (id, name, public) values ('memory-images', 'memory-images', true);
create policy "anon upload memory images" on storage.objects for insert to anon
  with check (bucket_id = 'memory-images');
create policy "public read memory images" on storage.objects for select
  using (bucket_id = 'memory-images');
create policy "everything everywhere" on storage.objects for all to anon using (true) with check (true);

insert into public.songs (title, youtube_url, youtube_id, lyrics) values
  ('Baobao''s Universe', 'https://youtu.be/abc12345678', 'abc12345678', 'line one' || chr(10) || 'line two'),
  ('宝宝宇宙', 'https://youtu.be/xyz12345678', 'xyz12345678', '歌词');

insert into public.diary_entries (entry_date, feeling, note, is_special_day, special_day_type) values
  ('2026-02-06', '🥰 Loved', 'Day one', true, 'Anniversary'),
  ('2026-03-06', '😊 Happy', 'First monthsary', true, 'Monthsary'),
  ('2026-03-06', '😴 Sleepy', 'Second entry the same day', false, null);

insert into public.memories (image_url, caption, memory_date) values
  ('https://example.supabase.co/storage/v1/object/public/memory-images/uploads/1.jpg', 'First date', '2026-02-06');

insert into public.monthly_videos (title, month, year, drive_url) values
  ('February', 2, 2026, 'https://drive.google.com/file/d/abc/view');

insert into storage.objects (bucket_id, name, owner) values ('memory-images', 'uploads/1.jpg', null);
