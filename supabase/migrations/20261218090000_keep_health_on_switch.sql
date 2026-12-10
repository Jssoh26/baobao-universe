-- Switching to a partner's space keeps your own health and fitness data.
--
-- Someone alone in their own space can switch to a partner's space with an
-- invite link; their solo space is then deleted (20261211090000). Health and
-- fitness rows belong to the person, but each also carries a couple_id with
-- "on delete cascade", so without this they would be deleted with the solo
-- space. This version moves that person's own rows to the new space first:
-- profile, weight, water, activity, meals, pending food-bot drafts, the
-- fitness companion and personal achievements. Everything else about the
-- switch is unchanged (the solo space's shared content is still removed).
-- EXP needs no move: the ledger belongs to the person, not the space.
--
-- Rollback: re-run the switch_to_partner_space definition from
-- 20261211090000_invite_switch_space.sql (no tables change here).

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

  -- Check the invite fully BEFORE anything is moved or deleted.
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

  -- Your own health and fitness data comes with you.
  update public.health_profiles    set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.weight_logs        set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.water_logs         set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.activity_logs      set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.food_entries       set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.food_drafts        set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.fitness_companions set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;
  update public.achievement_unlocks set couple_id = v_invite.couple_id where user_id = v_uid and couple_id = v_mine;

  delete from public.couples where id = v_mine;

  return public.accept_couple_invite(p_token, p_display_name);
end;
$$;

revoke execute on function public.switch_to_partner_space(text, text) from public, anon;
grant execute on function public.switch_to_partner_space(text, text) to authenticated;
