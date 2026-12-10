-- The food (nutrition) Telegram bot: a second bot, separate from the exercise
-- bot, with its own consent-based linking, update de-duplication, pending
-- AI estimates (drafts) and rate limits.
--
--   * Linking needs a code made on the website AFTER the person agrees that
--     photos/messages go to the AI provider. Linking the exercise bot does not
--     link this one.
--   * An AI estimate is only a draft until its owner taps Confirm. Only the
--     Telegram account that sent the photo can confirm, edit or discard it.
--   * Photos are never stored: a draft keeps Telegram's file_id (a pointer,
--     so an edit can re-read the photo from Telegram) and drafts are deleted
--     after 7 days.
--
-- Rollback (nothing existing is changed except delete_my_health_data, which
-- is re-created below to also remove drafts; re-run its 20261214090000 body to
-- restore):
--   drop function if exists public.create_food_bot_code, public.my_food_bot_status, public.unlink_my_food_bot,
--     public.nb_actor, public.nb_claim_update, public.nb_finish_update, public.nb_link_account,
--     public.nb_link_group, public.nb_group_migrated, public.nb_session_get, public.nb_session_set,
--     public.nb_ai_allow, public.nb_create_draft, public.nb_set_draft_message, public.nb_get_draft,
--     public.nb_update_draft, public.nb_confirm_draft, public.nb_discard_draft, public.nb_log_manual,
--     public.nb_day, public.nb_history, public.nb_entries, public.nb_delete_entry, public.nb_undo_entry,
--     public._nb_draft_json;
--   drop table if exists public.food_drafts, public.nutrition_ai_usage, public.nutrition_sessions,
--     public.nutrition_updates, public.nutrition_link_codes, public.nutrition_groups, public.nutrition_links;

create table public.nutrition_links (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  telegram_user_id bigint not null unique,
  username         text,
  first_name       text,
  consented_at     timestamptz not null,
  linked_at        timestamptz not null default now()
);

create table public.nutrition_groups (
  couple_id uuid primary key references public.couples (id) on delete cascade,
  chat_id   bigint not null unique,
  title     text,
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now()
);

create table public.nutrition_link_codes (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  couple_id    uuid not null references public.couples (id) on delete cascade,
  purpose      text not null check (purpose in ('nutrition', 'nutrition_group')),
  code_hash    bytea not null unique,
  consented_at timestamptz not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  used_at      timestamptz
);

create table public.nutrition_updates (
  update_id   bigint primary key,
  status      text not null check (status in ('processing', 'done')),
  claimed_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table public.nutrition_sessions (
  telegram_user_id bigint primary key,
  step             text not null,
  data             jsonb not null default '{}'::jsonb,
  expires_at       timestamptz not null
);

create table public.nutrition_ai_usage (
  id      bigserial primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index nutrition_ai_usage_user_at_idx on public.nutrition_ai_usage (user_id, at);

create table public.food_drafts (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  couple_id         uuid not null references public.couples (id) on delete cascade,
  telegram_user_id  bigint not null,
  chat_id           bigint not null,
  message_id        bigint,
  reply_message_id  bigint,
  source_key        text not null unique,
  source            text not null check (source in ('photo', 'text')),
  file_id           text,
  caption           text check (char_length(caption) <= 1000),
  items             jsonb not null,
  meal              text check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  confidence        text check (confidence in ('high', 'medium', 'low')),
  notes             text check (char_length(notes) <= 600),
  replaces_entry_id uuid references public.food_entries (id) on delete set null,
  eaten_at          timestamptz not null,
  status            text not null default 'pending' check (status in ('pending', 'confirmed', 'discarded')),
  entry_id          uuid references public.food_entries (id) on delete set null,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null default now() + interval '24 hours',
  decided_at        timestamptz
);
create index food_drafts_user_idx on public.food_drafts (user_id, created_at);

alter table public.nutrition_links      enable row level security;
alter table public.nutrition_groups     enable row level security;
alter table public.nutrition_link_codes enable row level security;
alter table public.nutrition_updates    enable row level security;
alter table public.nutrition_sessions   enable row level security;
alter table public.nutrition_ai_usage   enable row level security;
alter table public.food_drafts          enable row level security;

revoke all on public.nutrition_links, public.nutrition_groups, public.nutrition_link_codes,
  public.nutrition_updates, public.nutrition_sessions, public.nutrition_ai_usage, public.food_drafts
from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Website
-- ---------------------------------------------------------------------------

create or replace function public.create_food_bot_code(p_purpose text, p_consent boolean)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text := '';
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if p_purpose not in ('nutrition', 'nutrition_group') then
    raise exception 'Unknown link type.' using errcode = '22023';
  end if;
  if p_consent is distinct from true then
    raise exception 'Please agree to how the food bot uses your photos first.' using errcode = '22023';
  end if;
  for i in 0..7 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  update public.nutrition_link_codes set expires_at = least(expires_at, now())
   where user_id = auth.uid() and purpose = p_purpose and used_at is null;
  insert into public.nutrition_link_codes (user_id, couple_id, purpose, code_hash, consented_at, expires_at)
  values (auth.uid(), v_couple, p_purpose, extensions.digest(v_code, 'sha256'), now(), v_expires);
  return jsonb_build_object('code', v_code, 'purpose', p_purpose, 'expires_at', v_expires);
end;
$$;

create or replace function public.my_food_bot_status()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_couple uuid := public._require_member();
  v_link public.nutrition_links;
begin
  select * into v_link from public.nutrition_links where user_id = auth.uid();
  return jsonb_build_object(
    'linked', v_link.user_id is not null,
    'username', v_link.username,
    'linked_at', v_link.linked_at,
    'consented_at', v_link.consented_at,
    'group_linked', exists (select 1 from public.nutrition_groups where couple_id = v_couple),
    'pending_drafts', (select count(*) from public.food_drafts
                        where user_id = auth.uid() and status = 'pending' and expires_at > now()));
end;
$$;

create or replace function public.unlink_my_food_bot()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_member();
  delete from public.food_drafts where user_id = auth.uid() and status = 'pending';
  delete from public.nutrition_links where user_id = auth.uid();
end;
$$;

-- Health data deletion also removes the food bot's drafts and AI usage.
create or replace function public.delete_my_health_data(p_confirm text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_confirm is distinct from 'DELETE' then
    raise exception 'Type DELETE to confirm.' using errcode = '22023';
  end if;
  delete from public.food_drafts where user_id = auth.uid();
  delete from public.nutrition_ai_usage where user_id = auth.uid();
  delete from public.food_entries where user_id = auth.uid();
  delete from public.water_logs where user_id = auth.uid();
  delete from public.weight_logs where user_id = auth.uid();
  delete from public.activity_logs where user_id = auth.uid();
  delete from public.nutrition_targets where user_id = auth.uid();
  delete from public.health_sharing where user_id = auth.uid();
  delete from public.health_profiles where user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- Bot (service role, called by the nutrition-bot Edge Function after it has
-- verified Telegram's secret header)
-- ---------------------------------------------------------------------------

-- Who is talking: a linked account, in their own DM with the food bot or in
-- the group linked to their couple for the food bot.
create or replace function public.nb_actor(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_couple uuid;
  v_group bigint;
begin
  select user_id into v_user from public.nutrition_links where telegram_user_id = p_telegram_user_id;
  if v_user is null then
    raise exception 'NOT_LINKED' using errcode = 'P0001',
      hint = 'I don''t know you yet. On the website open Health → Food → Food bot, tick the box and link me.';
  end if;
  v_couple := public._user_couple(v_user);
  if v_couple is null then
    raise exception 'NO_COUPLE' using errcode = 'P0001', hint = 'Join a couple space on the website first.';
  end if;
  if p_chat_type = 'private' then
    if p_chat_id <> p_telegram_user_id then
      raise exception 'WRONG_CHAT' using errcode = 'P0001', hint = 'Use your own chat with me.';
    end if;
  elsif p_chat_type in ('group', 'supergroup') then
    select chat_id into v_group from public.nutrition_groups where couple_id = v_couple;
    if v_group is distinct from p_chat_id then
      raise exception 'WRONG_CHAT' using errcode = 'P0001', hint = 'This group is not linked to your couple space for food.';
    end if;
  else
    raise exception 'WRONG_CHAT' using errcode = 'P0001', hint = 'This chat type is not supported.';
  end if;
  return jsonb_build_object(
    'user_id', v_user, 'couple_id', v_couple,
    'chat_kind', case when p_chat_type = 'private' then 'dm' else 'group' end,
    'display_name', (select display_name from public.profiles where id = v_user),
    'timezone', (select timezone from public.couples where id = v_couple),
    'today', public.couple_today(v_couple),
    'diet', (select to_jsonb(diet) from public.health_profiles where user_id = v_user),
    'allergies', (select to_jsonb(allergies) from public.health_profiles where user_id = v_user));
end;
$$;

create or replace function public.nb_claim_update(p_update_id bigint)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_claimed bigint;
begin
  insert into public.nutrition_updates (update_id, status) values (p_update_id, 'processing')
  on conflict (update_id) do update
    set status = 'processing', claimed_at = now()
    where public.nutrition_updates.status = 'processing'
      and public.nutrition_updates.claimed_at < now() - interval '3 minutes'
  returning update_id into v_claimed;
  return v_claimed is not null;
end;
$$;

create or replace function public.nb_finish_update(p_update_id bigint, p_ok boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_ok then
    update public.nutrition_updates set status = 'done', finished_at = now() where update_id = p_update_id;
  else
    delete from public.nutrition_updates where update_id = p_update_id and status = 'processing';
  end if;
  delete from public.nutrition_updates where status = 'done' and finished_at < now() - interval '7 days';
  delete from public.food_drafts where created_at < now() - interval '7 days';
  delete from public.nutrition_ai_usage where at < now() - interval '2 days';
  delete from public.nutrition_sessions where expires_at <= now();
end;
$$;

create or replace function public.nb_link_account(p_code text, p_telegram_user_id bigint, p_username text, p_first_name text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.nutrition_link_codes;
  v_other uuid;
begin
  select * into v_code from public.nutrition_link_codes
   where code_hash = extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256') and purpose = 'nutrition'
   for update;
  if v_code.id is null or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'BAD_CODE' using errcode = 'P0001',
      hint = 'That code is invalid, used or expired. Make a new one on the website (codes last 10 minutes).';
  end if;
  select user_id into v_other from public.nutrition_links where telegram_user_id = p_telegram_user_id;
  if v_other is not null and v_other <> v_code.user_id then
    raise exception 'TAKEN' using errcode = 'P0001',
      hint = 'This Telegram account is linked to someone else. They can unlink it on the website.';
  end if;
  insert into public.nutrition_links (user_id, telegram_user_id, username, first_name, consented_at)
  values (v_code.user_id, p_telegram_user_id, left(p_username, 64), left(p_first_name, 64), v_code.consented_at)
  on conflict (user_id) do update
    set telegram_user_id = excluded.telegram_user_id, username = excluded.username,
        first_name = excluded.first_name, consented_at = excluded.consented_at, linked_at = now();
  update public.nutrition_link_codes set used_at = now() where id = v_code.id;
  return jsonb_build_object('user_id', v_code.user_id,
    'display_name', (select display_name from public.profiles where id = v_code.user_id));
end;
$$;

create or replace function public.nb_link_group(p_code text, p_telegram_user_id bigint, p_chat_id bigint, p_chat_title text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.nutrition_link_codes;
  v_sender uuid;
  v_other uuid;
begin
  select * into v_code from public.nutrition_link_codes
   where code_hash = extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256') and purpose = 'nutrition_group'
   for update;
  if v_code.id is null or v_code.used_at is not null or v_code.expires_at <= now() then
    raise exception 'BAD_CODE' using errcode = 'P0001',
      hint = 'That code is invalid, used or expired. Make a new one on the website (codes last 10 minutes).';
  end if;
  -- Only the person who made the code (linked to this bot) may post it.
  select user_id into v_sender from public.nutrition_links where telegram_user_id = p_telegram_user_id;
  if v_sender is distinct from v_code.user_id then
    raise exception 'NOT_YOURS' using errcode = 'P0001',
      hint = 'Only the person who made this code can use it, after linking their own account to me in a private chat.';
  end if;
  select couple_id into v_other from public.nutrition_groups where chat_id = p_chat_id;
  if v_other is not null and v_other <> v_code.couple_id then
    raise exception 'TAKEN' using errcode = 'P0001', hint = 'This group is already linked to another couple space.';
  end if;
  insert into public.nutrition_groups (couple_id, chat_id, title, linked_by)
  values (v_code.couple_id, p_chat_id, left(p_chat_title, 128), v_sender)
  on conflict (couple_id) do update
    set chat_id = excluded.chat_id, title = excluded.title, linked_by = excluded.linked_by, linked_at = now();
  update public.nutrition_link_codes set used_at = now() where id = v_code.id;
  return jsonb_build_object('couple_name', (select name from public.couples where id = v_code.couple_id));
end;
$$;

create or replace function public.nb_group_migrated(p_old_chat_id bigint, p_new_chat_id bigint)
returns void
language sql security definer
set search_path = ''
as $$
  update public.nutrition_groups set chat_id = p_new_chat_id where chat_id = p_old_chat_id;
$$;

create or replace function public.nb_session_get(p_telegram_user_id bigint)
returns jsonb
language sql security definer
set search_path = ''
as $$
  delete from public.nutrition_sessions where expires_at <= now();
  select to_jsonb(s) from public.nutrition_sessions s where s.telegram_user_id = p_telegram_user_id;
$$;

create or replace function public.nb_session_set(p_telegram_user_id bigint, p_step text, p_data jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_step is null then
    delete from public.nutrition_sessions where telegram_user_id = p_telegram_user_id;
    return;
  end if;
  insert into public.nutrition_sessions (telegram_user_id, step, data, expires_at)
  values (p_telegram_user_id, p_step, coalesce(p_data, '{}'::jsonb), now() + interval '30 minutes')
  on conflict (telegram_user_id) do update
    set step = excluded.step, data = excluded.data, expires_at = excluded.expires_at;
end;
$$;

-- Rate limit for AI calls: 12 per hour and 50 per day per person. Records
-- the call when allowed.
create or replace function public.nb_ai_allow(p_user_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_hour integer;
  v_day integer;
begin
  perform pg_advisory_xact_lock(hashtext('nb_ai:' || p_user_id::text));
  select count(*) filter (where at > now() - interval '1 hour'), count(*) filter (where at > now() - interval '1 day')
    into v_hour, v_day
    from public.nutrition_ai_usage where user_id = p_user_id and at > now() - interval '1 day';
  if v_hour >= 12 or v_day >= 50 then
    return jsonb_build_object('allowed', false, 'reason', case when v_day >= 50 then 'day' else 'hour' end);
  end if;
  insert into public.nutrition_ai_usage (user_id) values (p_user_id);
  return jsonb_build_object('allowed', true);
end;
$$;

create or replace function public._nb_draft_json(p_draft public.food_drafts)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_draft.id, 'status', p_draft.status, 'items', p_draft.items, 'meal', p_draft.meal,
    'confidence', p_draft.confidence, 'notes', p_draft.notes, 'source', p_draft.source,
    'file_id', p_draft.file_id, 'caption', p_draft.caption, 'chat_id', p_draft.chat_id,
    'reply_message_id', p_draft.reply_message_id, 'entry_id', p_draft.entry_id,
    'replaces_entry_id', p_draft.replaces_entry_id,
    'expired', p_draft.expires_at <= now(),
    'calories', (select round(sum((i ->> 'calories')::numeric)) from jsonb_array_elements(p_draft.items) i),
    'protein_g', (select round(sum((i ->> 'protein_g')::numeric), 1) from jsonb_array_elements(p_draft.items) i));
$$;

create or replace function public.nb_create_draft(
  p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text, p_message_id bigint, p_source_key text,
  p_source text, p_file_id text, p_caption text, p_items jsonb, p_meal text, p_confidence text, p_notes text,
  p_eaten_at timestamptz, p_replaces_entry_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public.nb_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_user uuid := (v_actor ->> 'user_id')::uuid;
  v_items jsonb := public._clean_food_items(p_items);
  v_draft public.food_drafts;
begin
  select * into v_draft from public.food_drafts where source_key = p_source_key;
  if v_draft.id is not null then
    if v_draft.user_id <> v_user then
      raise exception 'NOT_YOURS' using errcode = 'P0001', hint = 'That estimate belongs to someone else.';
    end if;
    return public._nb_draft_json(v_draft) || jsonb_build_object('duplicate', true);
  end if;
  if p_replaces_entry_id is not null and not exists (
       select 1 from public.food_entries where id = p_replaces_entry_id and user_id = v_user and deleted_at is null) then
    raise exception 'NOT_YOURS' using errcode = 'P0001', hint = 'You can only fix your own meals.';
  end if;
  insert into public.food_drafts (user_id, couple_id, telegram_user_id, chat_id, message_id, source_key, source,
    file_id, caption, items, meal, confidence, notes, eaten_at, replaces_entry_id)
  values (v_user, (v_actor ->> 'couple_id')::uuid, p_telegram_user_id, p_chat_id, p_message_id, p_source_key, p_source,
    p_file_id, left(p_caption, 1000), v_items,
    case when p_meal in ('breakfast', 'lunch', 'dinner', 'snack') then p_meal end,
    case when p_confidence in ('high', 'medium', 'low') then p_confidence end,
    left(nullif(btrim(coalesce(p_notes, '')), ''), 600), coalesce(p_eaten_at, now()), p_replaces_entry_id)
  returning * into v_draft;
  return public._nb_draft_json(v_draft) || jsonb_build_object('duplicate', false);
end;
$$;

create or replace function public.nb_set_draft_message(p_draft_id uuid, p_reply_message_id bigint)
returns void
language sql security definer
set search_path = ''
as $$
  update public.food_drafts set reply_message_id = p_reply_message_id where id = p_draft_id;
$$;

-- A draft, for its owner only.
create or replace function public.nb_get_draft(p_draft_id uuid, p_telegram_user_id bigint)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_draft public.food_drafts;
begin
  select * into v_draft from public.food_drafts where id = p_draft_id;
  if v_draft.id is null then
    raise exception 'GONE' using errcode = 'P0001', hint = 'That estimate has expired. Send the photo again.';
  end if;
  if v_draft.telegram_user_id <> p_telegram_user_id then
    raise exception 'NOT_YOURS' using errcode = 'P0001', hint = 'Only the person who sent this can confirm, edit or discard it.';
  end if;
  return public._nb_draft_json(v_draft);
end;
$$;

create or replace function public.nb_update_draft(
  p_draft_id uuid, p_telegram_user_id bigint, p_items jsonb, p_confidence text, p_notes text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_draft public.food_drafts;
begin
  perform public.nb_get_draft(p_draft_id, p_telegram_user_id);
  update public.food_drafts
     set items = public._clean_food_items(p_items),
         confidence = case when p_confidence in ('high', 'medium', 'low') then p_confidence else confidence end,
         notes = left(nullif(btrim(coalesce(p_notes, '')), ''), 600),
         expires_at = greatest(expires_at, now() + interval '1 hour')
   where id = p_draft_id and status = 'pending'
  returning * into v_draft;
  if v_draft.id is null then
    raise exception 'DECIDED' using errcode = 'P0001', hint = 'That estimate was already confirmed or discarded.';
  end if;
  return public._nb_draft_json(v_draft);
end;
$$;

create or replace function public.nb_confirm_draft(p_draft_id uuid, p_telegram_user_id bigint)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_draft public.food_drafts;
  v_entry jsonb;
begin
  perform public.nb_get_draft(p_draft_id, p_telegram_user_id);
  select * into v_draft from public.food_drafts where id = p_draft_id for update;
  if v_draft.status = 'confirmed' then
    return jsonb_build_object('duplicate', true, 'entry', public._food_entry_json(v_draft.entry_id));
  end if;
  if v_draft.status = 'discarded' then
    raise exception 'DECIDED' using errcode = 'P0001', hint = 'That estimate was discarded. Send it again to log it.';
  end if;
  if v_draft.expires_at <= now() then
    raise exception 'GONE' using errcode = 'P0001', hint = 'That estimate has expired. Send the photo again.';
  end if;
  -- Still a member of a couple space?
  perform public.nb_actor(p_telegram_user_id, v_draft.chat_id,
    case when v_draft.chat_id = p_telegram_user_id then 'private' else 'supergroup' end);

  if v_draft.replaces_entry_id is not null then
    update public.food_entries set ai_estimated = true, confidence = v_draft.confidence, updated_at = now()
     where id = v_draft.replaces_entry_id and user_id = v_draft.user_id and deleted_at is null;
    delete from public.food_items where entry_id = v_draft.replaces_entry_id;
    insert into public.food_items (entry_id, user_id, position, name, portion, grams, calories, protein_g, carbs_g,
                                   fat_g, sugar_g, fibre_g, sodium_mg, sat_fat_g, confidence)
    select v_draft.replaces_entry_id, v_draft.user_id, ord::smallint, i ->> 'name', i ->> 'portion',
           (i ->> 'grams')::numeric, (i ->> 'calories')::numeric, (i ->> 'protein_g')::numeric,
           (i ->> 'carbs_g')::numeric, (i ->> 'fat_g')::numeric, (i ->> 'sugar_g')::numeric,
           (i ->> 'fibre_g')::numeric, (i ->> 'sodium_mg')::numeric, (i ->> 'sat_fat_g')::numeric, i ->> 'confidence'
      from jsonb_array_elements(v_draft.items) with ordinality as t(i, ord);
    v_entry := public._food_entry_json(v_draft.replaces_entry_id);
  else
    v_entry := public._record_food_entry(v_draft.user_id, v_draft.meal, v_draft.items,
      case when v_draft.source = 'text' then left(v_draft.caption, 200) end,
      'telegram', 'nb:' || v_draft.id, v_draft.eaten_at, true, v_draft.confidence);
  end if;
  update public.food_drafts
     set status = 'confirmed', entry_id = (v_entry ->> 'id')::uuid, decided_at = now(),
         file_id = null  -- nothing more to read from Telegram
   where id = p_draft_id;
  return jsonb_build_object('duplicate', false, 'entry', v_entry,
    'day', public._health_member_day(v_draft.user_id, (v_entry ->> 'log_date')::date, true));
end;
$$;

create or replace function public.nb_discard_draft(p_draft_id uuid, p_telegram_user_id bigint)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  perform public.nb_get_draft(p_draft_id, p_telegram_user_id);
  update public.food_drafts set status = 'discarded', decided_at = now(), file_id = null, items = '[]'::jsonb
   where id = p_draft_id and status = 'pending'
  returning status into v_status;
  return jsonb_build_object('discarded', v_status is not null);
end;
$$;

-- Numbers the person typed themselves (/food rice 300 kcal): saved directly.
create or replace function public.nb_log_manual(
  p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text, p_message_id bigint, p_items jsonb,
  p_meal text, p_note text, p_eaten_at timestamptz
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public.nb_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_entry jsonb;
begin
  v_entry := public._record_food_entry((v_actor ->> 'user_id')::uuid, p_meal, p_items, p_note, 'telegram',
    'nbm:' || p_chat_id || ':' || p_message_id, p_eaten_at, false, null);
  return jsonb_build_object('entry', v_entry,
    'day', public._health_member_day((v_actor ->> 'user_id')::uuid, (v_entry ->> 'log_date')::date, true));
end;
$$;

-- The sender's own day (never the partner's: a group is shared).
create or replace function public.nb_day(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public.nb_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_user uuid := (v_actor ->> 'user_id')::uuid;
begin
  return jsonb_build_object(
    'actor', v_actor,
    'day', public._health_member_day(v_user, (v_actor ->> 'today')::date, true),
    'calculated', public._health_calc_for(v_user, (v_actor ->> 'today')::date));
end;
$$;

create or replace function public.nb_history(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text, p_days integer default 7)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public.nb_actor(p_telegram_user_id, p_chat_id, p_chat_type);
  v_user uuid := (v_actor ->> 'user_id')::uuid;
  v_today date := (v_actor ->> 'today')::date;
begin
  return jsonb_build_object('actor', v_actor, 'days', (
    select jsonb_agg(jsonb_build_object(
             'date', d::date,
             'consumed', public._food_day_totals(v_user, d::date),
             'target', public._target_on(v_user, d::date) -> 'calories',
             'protein_target', public._target_on(v_user, d::date) -> 'protein_g',
             'burned', public._burned_kcal(v_user, d::date)) order by d desc)
      from generate_series(v_today - (least(greatest(p_days, 1), 31) - 1), v_today, interval '1 day') d));
end;
$$;

create or replace function public.nb_entries(p_telegram_user_id bigint, p_chat_id bigint, p_chat_type text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor jsonb := public.nb_actor(p_telegram_user_id, p_chat_id, p_chat_type);
begin
  return coalesce((select jsonb_agg(public._food_entry_json(e.id) order by e.eaten_at desc, e.created_at desc)
                     from (select id, eaten_at, created_at from public.food_entries
                            where user_id = (v_actor ->> 'user_id')::uuid and deleted_at is null
                              and log_date >= (v_actor ->> 'today')::date - 1
                            order by eaten_at desc, created_at desc limit 8) e), '[]'::jsonb);
end;
$$;

create or replace function public.nb_delete_entry(p_telegram_user_id bigint, p_entry_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_done uuid;
begin
  select user_id into v_user from public.nutrition_links where telegram_user_id = p_telegram_user_id;
  if v_user is null then
    raise exception 'NOT_LINKED' using errcode = 'P0001', hint = 'Link me on the website first.';
  end if;
  update public.food_entries set deleted_at = now(), updated_at = now()
   where id = p_entry_id and user_id = v_user and deleted_at is null
  returning id into v_done;
  if v_done is null and not exists (select 1 from public.food_entries where id = p_entry_id and user_id = v_user) then
    raise exception 'NOT_YOURS' using errcode = 'P0001', hint = 'You can only remove your own meals.';
  end if;
  return jsonb_build_object('removed', v_done is not null);
end;
$$;

revoke all on function public.create_food_bot_code(text, boolean), public.my_food_bot_status(),
  public.unlink_my_food_bot(), public.delete_my_health_data(text)
from public, anon;
grant execute on function public.create_food_bot_code(text, boolean), public.my_food_bot_status(),
  public.unlink_my_food_bot(), public.delete_my_health_data(text)
to authenticated;

revoke all on function public.nb_actor(bigint, bigint, text), public.nb_claim_update(bigint),
  public.nb_finish_update(bigint, boolean), public.nb_link_account(text, bigint, text, text),
  public.nb_link_group(text, bigint, bigint, text), public.nb_group_migrated(bigint, bigint),
  public.nb_session_get(bigint), public.nb_session_set(bigint, text, jsonb), public.nb_ai_allow(uuid),
  public._nb_draft_json(public.food_drafts),
  public.nb_create_draft(bigint, bigint, text, bigint, text, text, text, text, jsonb, text, text, text, timestamptz, uuid),
  public.nb_set_draft_message(uuid, bigint), public.nb_get_draft(uuid, bigint),
  public.nb_update_draft(uuid, bigint, jsonb, text, text), public.nb_confirm_draft(uuid, bigint),
  public.nb_discard_draft(uuid, bigint),
  public.nb_log_manual(bigint, bigint, text, bigint, jsonb, text, text, timestamptz),
  public.nb_day(bigint, bigint, text), public.nb_history(bigint, bigint, text, integer),
  public.nb_entries(bigint, bigint, text), public.nb_delete_entry(bigint, uuid)
from public, anon, authenticated;
grant execute on function public.nb_actor(bigint, bigint, text), public.nb_claim_update(bigint),
  public.nb_finish_update(bigint, boolean), public.nb_link_account(text, bigint, text, text),
  public.nb_link_group(text, bigint, bigint, text), public.nb_group_migrated(bigint, bigint),
  public.nb_session_get(bigint), public.nb_session_set(bigint, text, jsonb), public.nb_ai_allow(uuid),
  public.nb_create_draft(bigint, bigint, text, bigint, text, text, text, text, jsonb, text, text, text, timestamptz, uuid),
  public.nb_set_draft_message(uuid, bigint), public.nb_get_draft(uuid, bigint),
  public.nb_update_draft(uuid, bigint, jsonb, text, text), public.nb_confirm_draft(uuid, bigint),
  public.nb_discard_draft(uuid, bigint),
  public.nb_log_manual(bigint, bigint, text, bigint, jsonb, text, text, timestamptz),
  public.nb_day(bigint, bigint, text), public.nb_history(bigint, bigint, text, integer),
  public.nb_entries(bigint, bigint, text), public.nb_delete_entry(bigint, uuid)
to service_role;
