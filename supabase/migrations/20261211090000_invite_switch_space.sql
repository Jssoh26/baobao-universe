-- Invite links that work even when the partner already made their own space.
--
-- A common first-time mix-up: the partner opens the website before (or
-- without) the invite link, creates a space of their own, and from then on
-- every invite link is refused with "You are already in a couple space".
--
-- preview_couple_invite: what an invite link is for (space name, who sent
--   it) and whether it can be used, so the website can explain instead of
--   silently dropping it.
-- switch_to_partner_space: for someone who is ALONE in their own space, the
--   invite is checked first, then their own space (and everything in it) is
--   deleted and they join their partner's, all in one transaction. A space
--   shared with someone can never be left this way.

create or replace function public.preview_couple_invite(p_token text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.couple_invites;
  v_mine uuid;
  v_status text;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  if p_token is not null and char_length(p_token) >= 20 then
    select * into v_invite from public.couple_invites
     where token_hash = extensions.digest(p_token, 'sha256');
  end if;
  select couple_id into v_mine from public.couple_members where user_id = v_uid;

  v_status := case
    when v_invite.id is null or v_invite.revoked_at is not null then 'invalid'
    when v_invite.couple_id = v_mine then 'same_space'
    when v_invite.used_at is not null then 'used'
    when v_invite.expires_at <= now() then 'expired'
    when (select count(*) from public.couple_members where couple_id = v_invite.couple_id) >= 2 then 'full'
    else 'ok'
  end;

  return jsonb_build_object(
    'status', v_status,
    -- Names only for a link that is (or was) real.
    'couple_name', case when v_status <> 'invalid' then (select name from public.couples where id = v_invite.couple_id) end,
    'inviter_name', case when v_status <> 'invalid' then (select display_name from public.profiles where id = v_invite.created_by) end,
    'my_space', case when v_mine is not null then jsonb_build_object(
      'name', (select name from public.couples where id = v_mine),
      'members', (select count(*) from public.couple_members where couple_id = v_mine)) end);
end;
$$;

create or replace function public.switch_to_partner_space(p_token text, p_display_name text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.couple_invites;
  v_mine uuid;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  select couple_id into v_mine from public.couple_members where user_id = v_uid;
  if v_mine is null then
    return public.accept_couple_invite(p_token, p_display_name);
  end if;

  -- Check the invite fully BEFORE anything is deleted.
  select * into v_invite from public.couple_invites
   where token_hash = extensions.digest(coalesce(p_token, ''), 'sha256')
   for update;
  if v_invite.id is null or v_invite.revoked_at is not null then
    raise exception 'This invite link is not valid.' using errcode = '22023';
  end if;
  if v_invite.couple_id = v_mine then
    raise exception 'This invite link is for the space you are already in. Send it to your partner instead.' using errcode = '22023';
  end if;
  if v_invite.used_at is not null then
    raise exception 'This invite link has already been used.' using errcode = '22023';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'This invite link has expired. Ask your partner for a new one.' using errcode = '22023';
  end if;
  perform 1 from public.couples where id = v_invite.couple_id for update;
  if (select count(*) from public.couple_members where couple_id = v_invite.couple_id) >= 2 then
    raise exception 'This couple space is already full.' using errcode = '23514';
  end if;

  -- Only a space you are alone in can be left (and it is then deleted).
  perform 1 from public.couples where id = v_mine for update;
  if (select count(*) from public.couple_members where couple_id = v_mine) > 1 then
    raise exception 'You already share a space with someone, so you can''t switch to another one.' using errcode = '42501';
  end if;
  delete from public.couples where id = v_mine;

  return public.accept_couple_invite(p_token, p_display_name);
end;
$$;

revoke execute on function public.preview_couple_invite(text), public.switch_to_partner_space(text, text) from public, anon;
grant execute on function public.preview_couple_invite(text), public.switch_to_partner_space(text, text) to authenticated;
