create table songs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  youtube_url text not null,
  youtube_id text,
  lyrics text not null,
  created_at timestamp default now()
);