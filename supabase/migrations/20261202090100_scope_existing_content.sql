-- Phase 1 · Scope the existing songs, diary, memories and monthly videos to a couple
--
-- Existing rows are preserved. They get couple_id = NULL and become invisible
-- to the website until an administrator assigns them to the first couple with
-- public.admin_assign_legacy_content(...) (see docs/LEGACY-CONTENT.md).
--
-- Sharing rules
--   songs, memories, monthly_videos : shared couple content. Both members can
--                                     read, add, edit and delete.
--   diary_entries                   : authored by one person, PRIVATE by default.
--                                     Partner sees it only when is_shared = true.
--                                     Only the author edits/deletes. Legacy
--                                     entries with an unknown author
--                                     (author_id IS NULL) stay shared and are
--                                     editable by both members.
--
-- The migration REPLACES every existing policy on these four tables because
-- permissive policies are OR-ed together: one leftover "allow anon" policy
-- would silently defeat the couple scoping.
--
-- Production already has couple_id/created_by on songs, memories and videos,
-- and diary_entries.user_id (author) + visibility ('public'/'private'). Those
-- are adopted: user_id becomes author_id, and visibility becomes is_shared
-- (public -> shared, private -> private) with a read-only `visibility`
-- column kept for compatibility. A PRIVATE legacy entry whose author is
-- unknown stays hidden from both partners until someone is recorded as its
-- author (see admin_assign_legacy_content / docs/LEGACY-CONTENT.md).

do $$
declare
  t text;
  pol record;
begin
  foreach t in array array['songs', 'diary_entries', 'memories', 'monthly_videos'] loop
    if to_regclass('public.' || t) is null then
      raise exception 'Expected existing table public.% was not found. Export the live schema and review this migration.', t;
    end if;
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ownership columns
-- ---------------------------------------------------------------------------

alter table public.songs
  add column if not exists couple_id  uuid references public.couples (id) on delete cascade,
  add column if not exists created_by uuid references auth.users (id) on delete set null;

alter table public.memories
  add column if not exists couple_id    uuid references public.couples (id) on delete cascade,
  add column if not exists created_by   uuid references auth.users (id) on delete set null,
  add column if not exists storage_path text;

alter table public.monthly_videos
  add column if not exists couple_id  uuid references public.couples (id) on delete cascade,
  add column if not exists created_by uuid references auth.users (id) on delete set null;

-- Adopt production's author column.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'diary_entries' and column_name = 'user_id')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'diary_entries' and column_name = 'author_id') then
    alter table public.diary_entries rename column user_id to author_id;
  end if;
end;
$$;

alter table public.diary_entries
  add column if not exists couple_id uuid references public.couples (id) on delete cascade,
  add column if not exists author_id uuid references auth.users (id) on delete cascade,
  add column if not exists is_shared boolean;

-- Privacy: production's visibility decides (private stays private). Without a
-- visibility column, everything written before was visible to both of you,
-- so those entries stay shared. New entries default to private.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'diary_entries'
                and column_name = 'visibility' and is_generated = 'NEVER') then
    update public.diary_entries set is_shared = (visibility = 'public') where is_shared is null;
    alter table public.diary_entries drop constraint if exists diary_entries_visibility_check;
    alter table public.diary_entries drop column visibility;
  end if;
end;
$$;
update public.diary_entries set is_shared = true where is_shared is null;
alter table public.diary_entries
  alter column is_shared set default false,
  alter column is_shared set not null;
-- Read-only compatibility column for anything that still reads `visibility`.
alter table public.diary_entries
  add column if not exists visibility text generated always as (case when is_shared then 'public' else 'private' end) stored;

-- Deleting an account must not be blocked by content it created: created_by
-- links become ON DELETE SET NULL (production's had no delete action).
do $$
declare
  t text;
  fk record;
begin
  foreach t in array array['songs', 'memories', 'monthly_videos'] loop
    for fk in
      select con.conname from pg_constraint con
       where con.conrelid = format('public.%I', t)::regclass and con.contype = 'f'
         and con.confrelid = 'auth.users'::regclass
         and con.conkey = array[(select attnum from pg_attribute where attrelid = format('public.%I', t)::regclass and attname = 'created_by')]
    loop
      execute format('alter table public.%I drop constraint %I', t, fk.conname);
    end loop;
    execute format('alter table public.%I add constraint %I foreign key (created_by) references auth.users (id) on delete set null',
                   t, t || '_created_by_fkey');
  end loop;
end;
$$;

create index if not exists songs_couple_idx          on public.songs (couple_id);
create index if not exists memories_couple_idx       on public.memories (couple_id);
create index if not exists monthly_videos_couple_idx on public.monthly_videos (couple_id);
create index if not exists diary_entries_couple_date_idx on public.diary_entries (couple_id, entry_date);

-- ---------------------------------------------------------------------------
-- Ownership triggers: fill scope on insert, keep it immutable on update
-- ---------------------------------------------------------------------------

create or replace function public.scope_couple_content()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_owner_col text := case when tg_table_name = 'diary_entries' then 'author_id' else 'created_by' end;
  v_new jsonb := to_jsonb(new);
  v_old jsonb;
begin
  -- Only API callers (anon/authenticated) are constrained. The SQL editor,
  -- the service role and trusted SECURITY DEFINER maintenance functions such
  -- as admin_assign_legacy_content run as other roles.
  if v_uid is null or current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_new := v_new
      || jsonb_build_object('couple_id', coalesce(v_new ->> 'couple_id', public.current_couple_id()::text))
      || jsonb_build_object(v_owner_col, v_uid);
  else
    v_old := to_jsonb(old);
    v_new := v_new
      || jsonb_build_object('couple_id', v_old -> 'couple_id')
      || jsonb_build_object(v_owner_col, v_old -> v_owner_col);
  end if;

  return jsonb_populate_record(new, v_new);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['songs', 'diary_entries', 'memories', 'monthly_videos'] loop
    execute format('drop trigger if exists scope_couple_content on public.%I', t);
    execute format(
      'create trigger scope_couple_content before insert or update on public.%I
         for each row execute function public.scope_couple_content()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.songs          enable row level security;
alter table public.memories       enable row level security;
alter table public.monthly_videos enable row level security;
alter table public.diary_entries  enable row level security;

revoke all on public.songs, public.memories, public.monthly_videos, public.diary_entries from anon;
grant select, insert, update, delete
  on public.songs, public.memories, public.monthly_videos, public.diary_entries
  to authenticated;

-- Shared couple content
do $$
declare
  t text;
begin
  foreach t in array array['songs', 'memories', 'monthly_videos'] loop
    execute format($f$
      create policy "%1$s: couple members read" on public.%1$I
        for select to authenticated using (public.is_couple_member(couple_id))$f$, t);
    execute format($f$
      create policy "%1$s: couple members add" on public.%1$I
        for insert to authenticated
        with check (public.is_couple_member(couple_id) and created_by = auth.uid())$f$, t);
    execute format($f$
      create policy "%1$s: couple members edit" on public.%1$I
        for update to authenticated
        using (public.is_couple_member(couple_id))
        with check (public.is_couple_member(couple_id))$f$, t);
    execute format($f$
      create policy "%1$s: couple members delete" on public.%1$I
        for delete to authenticated using (public.is_couple_member(couple_id))$f$, t);
  end loop;
end;
$$;

-- Diary: private by default, author-owned
-- Legacy entries (author unknown) are readable only if they were shared;
-- a private one stays hidden until someone is recorded as its author.
create policy "diary: read own or shared"
  on public.diary_entries for select to authenticated
  using (
    public.is_couple_member(couple_id)
    and (author_id = auth.uid() or is_shared)
  );

create policy "diary: write own"
  on public.diary_entries for insert to authenticated
  with check (public.is_couple_member(couple_id) and author_id = auth.uid());

create policy "diary: edit own or shared legacy"
  on public.diary_entries for update to authenticated
  using (public.is_couple_member(couple_id) and (author_id = auth.uid() or (author_id is null and is_shared)))
  with check (public.is_couple_member(couple_id) and (author_id = auth.uid() or (author_id is null and is_shared)));

create policy "diary: delete own or shared legacy"
  on public.diary_entries for delete to authenticated
  using (public.is_couple_member(couple_id) and (author_id = auth.uid() or (author_id is null and is_shared)));

-- ---------------------------------------------------------------------------
-- Admin: assign pre-existing content to the first couple
-- ---------------------------------------------------------------------------

create or replace function public.admin_assign_legacy_content(
  p_couple_id uuid,
  p_diary_author uuid default null,
  p_dry_run boolean default true
)
returns table (content text, unassigned_rows bigint, assigned_rows bigint)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_songs bigint; v_memories bigint; v_videos bigint; v_diary bigint; v_private bigint;
begin
  if not exists (select 1 from public.couples where id = p_couple_id) then
    raise exception 'Couple % does not exist.', p_couple_id;
  end if;
  if p_diary_author is not null and not exists (
       select 1 from public.couple_members where couple_id = p_couple_id and user_id = p_diary_author) then
    raise exception 'Diary author % is not a member of couple %.', p_diary_author, p_couple_id;
  end if;

  select count(*) into v_songs    from public.songs          where couple_id is null;
  select count(*) into v_memories from public.memories       where couple_id is null;
  select count(*) into v_videos   from public.monthly_videos where couple_id is null;
  select count(*) into v_diary    from public.diary_entries  where couple_id is null;
  select count(*) into v_private  from public.diary_entries  where couple_id is null and not is_shared and author_id is null;

  if not p_dry_run then
    update public.songs          set couple_id = p_couple_id where couple_id is null;
    update public.memories       set couple_id = p_couple_id where couple_id is null;
    update public.monthly_videos set couple_id = p_couple_id where couple_id is null;
    -- Diary entries keep is_shared = true. author_id stays NULL (shared,
    -- editable by both) unless an author is explicitly supplied.
    update public.diary_entries
       set couple_id = p_couple_id,
           author_id = coalesce(author_id, p_diary_author)
     where couple_id is null;
  end if;

  return query values
    ('songs',          v_songs,    case when p_dry_run then 0 else v_songs end),
    ('memories',       v_memories, case when p_dry_run then 0 else v_memories end),
    ('monthly_videos', v_videos,   case when p_dry_run then 0 else v_videos end),
    ('diary_entries',  v_diary,    case when p_dry_run then 0 else v_diary end),
    -- Of those diary entries: private ones with no author. They stay hidden
    -- from both partners until an author is recorded (p_diary_author or a
    -- per-entry update), because only the author may see a private entry.
    ('diary_entries (private, author unknown)', v_private,
       case when p_dry_run or p_diary_author is null then 0 else v_private end);
end;
$$;

-- Only the database owner (SQL editor) or the service role may run this.
revoke execute on function public.admin_assign_legacy_content(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_assign_legacy_content(uuid, uuid, boolean) to service_role;
revoke execute on function public.scope_couple_content() from public, anon, authenticated;
