-- Join a couple space by its name and a join password, without an invite link.
--
-- A member of a space that still has room turns this on by setting a join
-- password (Our Space → Partner). Their partner then types the space name and
-- the password. While it is on, the space name must be unique among spaces
-- that allow joining this way. It turns itself off when the space is full.
--
-- Security:
--  - the password is stored only as a bcrypt hash, in a table no client role
--    can read or write; everything goes through the functions below;
--  - a wrong name and a wrong password look the same to the person trying;
--  - wrong tries are limited: 5 per person per 15 minutes, and a space stops
--    accepting its password after 20 wrong tries in an hour (tries are kept
--    for a day only).

create table public.couple_join_settings (
  couple_id     uuid primary key references public.couples (id) on delete cascade,
  name_key      text not null unique,
  password_hash text not null,
  set_by        uuid references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now()
);
alter table public.couple_join_settings enable row level security;
revoke all on public.couple_join_settings from public, anon, authenticated;

create table public.couple_join_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  couple_id  uuid references public.couples (id) on delete cascade,
  succeeded  boolean not null,
  created_at timestamptz not null default now()
);
create index couple_join_attempts_user on public.couple_join_attempts (user_id, created_at);
create index couple_join_attempts_couple on public.couple_join_attempts (couple_id, created_at);
alter table public.couple_join_attempts enable row level security;
revoke all on public.couple_join_attempts from public, anon, authenticated;

-- "  Baobao   Universe " and "baobao universe" are the same name.
create or replace function public.space_name_key(p_name text)
returns text
language sql immutable
set search_path = ''
as $$ select lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')) $$;

-- Renaming a space keeps its join name in step (and refuses a clash).
create or replace function public.couple_join_follow_rename()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if public.space_name_key(new.name) is distinct from public.space_name_key(old.name) then
    begin
      update public.couple_join_settings
         set name_key = public.space_name_key(new.name)
       where couple_id = new.id;
    exception when unique_violation then
      raise exception 'Another space that can be joined by name is already called “%”. Pick a different name, or turn off joining by name first.', new.name
        using errcode = '23505';
    end;
  end if;
  return new;
end;
$$;
create trigger couple_join_follow_rename after update of name on public.couples
  for each row execute function public.couple_join_follow_rename();

-- A full space no longer needs (or allows) joining by password.
create or replace function public.couple_join_off_when_full()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.couple_members where couple_id = new.couple_id) >= 2 then
    delete from public.couple_join_settings where couple_id = new.couple_id;
  end if;
  return new;
end;
$$;
create trigger couple_join_off_when_full after insert on public.couple_members
  for each row execute function public.couple_join_off_when_full();

-- Turn joining by name on (with a new password), or off (p_password null).
create or replace function public.set_space_join_password(p_password text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_couple uuid;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  select couple_id into v_couple from public.couple_members where user_id = v_uid;
  if v_couple is null then
    raise exception 'You are not in a couple space yet.' using errcode = '42501';
  end if;

  if p_password is null then
    delete from public.couple_join_settings where couple_id = v_couple;
    return public.my_space_join_status();
  end if;

  if char_length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'The join password needs 8 to 72 characters.' using errcode = '22023';
  end if;
  perform 1 from public.couples where id = v_couple for update;
  if (select count(*) from public.couple_members where couple_id = v_couple) >= 2 then
    raise exception 'Your space already has two people, so nobody else can join.' using errcode = '23514';
  end if;
  select name into v_name from public.couples where id = v_couple;

  begin
    insert into public.couple_join_settings (couple_id, name_key, password_hash, set_by, updated_at)
    values (v_couple, public.space_name_key(v_name),
            extensions.crypt(p_password, extensions.gen_salt('bf', 10)), v_uid, now())
    on conflict (couple_id) do update
       set name_key = excluded.name_key, password_hash = excluded.password_hash,
           set_by = excluded.set_by, updated_at = excluded.updated_at;
  exception when unique_violation then
    raise exception 'Another space that can be joined by name is already called “%”. Rename your space (Couple space → Space name) and try again.', v_name
      using errcode = '23505';
  end;
  return public.my_space_join_status();
end;
$$;

create or replace function public.my_space_join_status()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', s.couple_id is not null,
    'updated_at', s.updated_at,
    'set_by_name', (select display_name from public.profiles where id = s.set_by))
    from public.couple_members m
    left join public.couple_join_settings s on s.couple_id = m.couple_id
   where m.user_id = auth.uid()
$$;

-- Join by space name + password. Returns {status, ...}; wrong tries are
-- recorded (so they are returned, not raised, to keep the record).
--   joined         you are now in the space (couple_id)
--   no_match       no space with that name and password
--   too_many       too many wrong tries; wait
--   same_space     that's your own space
--   shared         you already share a space with someone
--   needs_replace  you're alone in your own space: call again with
--                  p_replace_own = true to delete it and join
create or replace function public.join_space_with_password(
  p_space_name text, p_password text, p_display_name text, p_replace_own boolean default false)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_settings public.couple_join_settings;
  v_mine uuid;
  v_ok boolean;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  -- Only recent tries matter; don't keep the rest.
  delete from public.couple_join_attempts where created_at < now() - interval '1 day';
  if (select count(*) from public.couple_join_attempts
       where user_id = v_uid and not succeeded and created_at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('status', 'too_many');
  end if;

  select * into v_settings from public.couple_join_settings
   where name_key = public.space_name_key(p_space_name);
  if v_settings.couple_id is not null
     and (select count(*) from public.couple_join_attempts
           where couple_id = v_settings.couple_id and not succeeded
             and created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('status', 'too_many');
  end if;

  -- Same work whether or not the name exists, so timing doesn't tell.
  v_ok := coalesce(p_password, '') <> '' and octet_length(p_password) <= 72 and
          extensions.crypt(p_password,
            coalesce(v_settings.password_hash, '$2a$10$lpwK81oFRUvhcoLMiQrNXu08KCjJhKte4zF2fVK5XEywFUqs.wrUi'))
          = coalesce(v_settings.password_hash, '-');
  if not v_ok then
    insert into public.couple_join_attempts (user_id, couple_id, succeeded)
    values (v_uid, v_settings.couple_id, false);
    return jsonb_build_object('status', 'no_match');
  end if;

  select couple_id into v_mine from public.couple_members where user_id = v_uid;
  if v_mine = v_settings.couple_id then
    return jsonb_build_object('status', 'same_space');
  end if;

  perform 1 from public.couples where id = v_settings.couple_id for update;
  if (select count(*) from public.couple_members where couple_id = v_settings.couple_id) >= 2 then
    return jsonb_build_object('status', 'no_match');
  end if;

  if v_mine is not null then
    perform 1 from public.couples where id = v_mine for update;
    if (select count(*) from public.couple_members where couple_id = v_mine) > 1 then
      return jsonb_build_object('status', 'shared');
    end if;
    if not coalesce(p_replace_own, false) then
      return jsonb_build_object('status', 'needs_replace',
        'couple_name', (select name from public.couples where id = v_settings.couple_id),
        'my_space_name', (select name from public.couples where id = v_mine));
    end if;
    delete from public.couples where id = v_mine;
  end if;

  perform public.upsert_my_profile(p_display_name, null);
  insert into public.couple_members (couple_id, user_id) values (v_settings.couple_id, v_uid);
  insert into public.couple_join_attempts (user_id, couple_id, succeeded)
  values (v_uid, v_settings.couple_id, true);
  return jsonb_build_object('status', 'joined', 'couple_id', v_settings.couple_id);
end;
$$;

revoke execute on function public.set_space_join_password(text), public.my_space_join_status(),
  public.join_space_with_password(text, text, text, boolean),
  public.couple_join_follow_rename(), public.couple_join_off_when_full()
  from public, anon;
grant execute on function public.set_space_join_password(text), public.my_space_join_status(),
  public.join_space_with_password(text, text, text, boolean)
  to authenticated;
