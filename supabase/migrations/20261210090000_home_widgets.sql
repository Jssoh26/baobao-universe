-- Home-screen widgets (iPhone via Scriptable, Android via KWGT).
--
-- A phone widget can't sign in, so each person can make one private widget
-- link. Only a hash of its token is stored; the link is shown once, can be
-- replaced (which stops the old one) or turned off. The `widget` Edge
-- Function exchanges it for a read-only summary of that person's own view:
-- days together, today's exercise, their Xiaobaobao and today's plans.

create table if not exists public.widget_tokens (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  token_hash   bytea not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.widget_tokens enable row level security;
-- No policies: only the security-definer functions below touch it.
revoke all on public.widget_tokens from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Website RPCs (signed-in user, own link only)
-- ---------------------------------------------------------------------------

-- Makes a new link token (replacing any old one) and returns it once.
create or replace function public.create_my_widget_token()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform public._require_member();
  insert into public.widget_tokens (user_id, token_hash)
  values (v_user, extensions.digest(v_token, 'sha256'))
  on conflict (user_id) do update
    set token_hash = excluded.token_hash, created_at = now(), last_used_at = null;
  return jsonb_build_object('token', v_token, 'created_at', now());
end;
$$;

create or replace function public.revoke_my_widget_token()
returns void
language sql security definer
set search_path = ''
as $$
  delete from public.widget_tokens where user_id = auth.uid();
$$;

create or replace function public.my_widget_token_status()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('active', true, 'created_at', w.created_at, 'last_used_at', w.last_used_at)
       from public.widget_tokens w where w.user_id = auth.uid()),
    jsonb_build_object('active', false));
$$;

revoke execute on function public.create_my_widget_token(), public.revoke_my_widget_token(),
  public.my_widget_token_status() from public, anon;
grant execute on function public.create_my_widget_token(), public.revoke_my_widget_token(),
  public.my_widget_token_status() to authenticated;

-- ---------------------------------------------------------------------------
-- widget Edge Function RPCs (service role only)
-- ---------------------------------------------------------------------------

-- Whose widget link is this? Null when it is unknown or was turned off.
create or replace function public.widget_resolve(p_token text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{48}$' then
    return null;
  end if;
  update public.widget_tokens
     set last_used_at = now()
   where token_hash = extensions.digest(p_token, 'sha256')
  returning user_id into v_user;
  -- Someone who left their couple space gets nothing.
  if v_user is null or not exists (select 1 from public.couple_members where user_id = v_user) then
    return null;
  end if;
  return v_user;
end;
$$;

-- Days together and today's exercise for both partners, as this person sees
-- them on the website.
create or replace function public.widget_summary(p_user_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with me as (
    select m.couple_id, c.name, c.timezone, c.together_since, public.couple_today(m.couple_id) as today
      from public.couple_members m
      join public.couples c on c.id = m.couple_id
     where m.user_id = p_user_id
  )
  select jsonb_build_object(
    'couple_name', me.name,
    'timezone', me.timezone,
    'today', me.today,
    'together_since', me.together_since,
    'days_together', case when me.together_since is not null then me.today - me.together_since end,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'is_me', cm.user_id = p_user_id,
               'display_name', p.display_name,
               'avatar_emoji', p.avatar_emoji,
               'balances', public.exercise_balances_json(cm.user_id, me.today))
             order by cm.user_id <> p_user_id, cm.joined_at), '[]'::jsonb)
        from public.couple_members cm
        left join public.profiles p on p.id = cm.user_id
       where cm.couple_id = me.couple_id))
  from me;
$$;

revoke execute on function public.widget_resolve(text), public.widget_summary(uuid)
  from public, anon, authenticated;
grant execute on function public.widget_resolve(text), public.widget_summary(uuid) to service_role;
