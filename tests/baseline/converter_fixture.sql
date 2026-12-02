-- CONVERTER TEST FIXTURE — an invented schema used only to prove that
-- scripts/baseline-from-export.mjs rebuilds what the export describes. It is
-- deliberately rich (enum, identity, sequence, view, sign-up trigger, FKs,
-- policies). It is NOT a claim about what production looks like.

create type public.member_role as enum ('owner', 'partner');
create sequence public.memory_seq;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now()
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name) values (new.id, new.raw_user_meta_data ->> 'name');
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create table public.couples (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Us',
  anniversary date,
  invite_code text unique,
  created_at timestamptz default now()
);

create table public.couple_members (
  id bigint generated always as identity primary key,
  couple_id uuid not null references public.couples (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'partner',
  joined_at timestamptz default now(),
  constraint couple_members_user_unique unique (user_id)
);
create index couple_members_couple_idx on public.couple_members (couple_id);

create table public.diary_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  feeling text,
  note text,
  additional_information text,
  is_special_day boolean default false,
  special_day_type text,
  user_id uuid references auth.users (id),
  is_private boolean not null default false,
  created_at timestamptz default now(),
  constraint diary_feeling_len check (char_length(feeling) < 50)
);

create table public.songs (id uuid primary key default gen_random_uuid(), title text not null, youtube_url text not null, youtube_id text, lyrics text not null, created_at timestamp default now());
create table public.memories (id bigint primary key default nextval('public.memory_seq'), image_url text not null, caption text, memory_date date, location text,
  created_at timestamptz default now(), caption_length int generated always as (char_length(coalesce(caption, ''))) stored);
create table public.monthly_videos (id uuid primary key default gen_random_uuid(), title text not null, description text, month int, year int, drive_url text not null, thumbnail_url text, created_at timestamptz default now());

create view public.shared_diary as select id, entry_date, feeling from public.diary_entries where not is_private;

alter table public.profiles enable row level security;
alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.diary_entries enable row level security;
alter table public.songs enable row level security;

create policy "own profile" on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "members see couple" on public.couples for select to authenticated
  using (exists (select 1 from public.couple_members m where m.couple_id = couples.id and m.user_id = auth.uid()));
create policy "see own membership" on public.couple_members for select to authenticated using (user_id = auth.uid());
create policy "author or shared" on public.diary_entries for select to authenticated using (user_id = auth.uid() or not is_private);
create policy "author writes" on public.diary_entries for insert to authenticated with check (user_id = auth.uid());
create policy "anyone reads songs" on public.songs for select using (true);
create policy "only owners" on public.couples as restrictive for update to authenticated using (true);

revoke all on public.couple_members from anon;
revoke insert, update, delete on public.couples from anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('memory-images', 'memory-images', true, null, null);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('private-stuff', 'private-stuff', false, 1048576, array['image/png']);
create policy "anon upload memory images" on storage.objects for insert to anon with check (bucket_id = 'memory-images');

-- A few rows so the export has row counts to reproduce (synthetic).
insert into auth.users (email, raw_user_meta_data) select 'fixture-' || g || '@example.test', jsonb_build_object('name', 'Fixture ' || g) from generate_series(1, 6) g;
insert into public.couples (name) values ('A'), ('B'), ('C');
insert into public.diary_entries (entry_date, feeling, user_id, is_private)
select current_date - g, 'Happy', (select id from auth.users order by email limit 1 offset g % 6), g % 3 = 0 from generate_series(1, 12) g;
insert into public.songs (title, youtube_url, lyrics) values ('s1', 'u', 'l');
insert into public.memories (image_url) values ('x'), ('y');
