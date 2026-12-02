-- Phase 1 · Private couple media storage
--
-- New uploads go to the PRIVATE bucket "couple-media" under
--   <couple_id>/<feature>/<file>
-- and are shown through short-lived signed URLs. Storage policies only allow
-- members of that couple to read, add, replace or delete files in its folder.
--
-- The legacy PUBLIC bucket "memory-images" is left readable so existing
-- memories keep working, but any policy that let anyone upload/change/delete
-- files there is removed. See docs/LEGACY-CONTENT.md for moving old files into
-- the private bucket and then making memory-images private.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'couple-media', 'couple-media', false, 52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif',
        'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Returns the couple id encoded in the first path segment, or NULL.
create or replace function public.storage_couple_id(p_object_name text)
returns uuid
language plpgsql immutable
set search_path = ''
as $$
declare
  v_first text := split_part(p_object_name, '/', 1);
begin
  if v_first ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and position('/' in p_object_name) > 0 then
    return v_first::uuid;
  end if;
  return null;
end;
$$;

grant execute on function public.storage_couple_id(text) to authenticated;

create policy "couple-media: members read"
  on storage.objects for select to authenticated
  using (bucket_id = 'couple-media' and public.is_couple_member(public.storage_couple_id(name)));

create policy "couple-media: members upload"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'couple-media' and public.is_couple_member(public.storage_couple_id(name)));

create policy "couple-media: members replace"
  on storage.objects for update to authenticated
  using (bucket_id = 'couple-media' and public.is_couple_member(public.storage_couple_id(name)))
  with check (bucket_id = 'couple-media' and public.is_couple_member(public.storage_couple_id(name)));

create policy "couple-media: members delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'couple-media' and public.is_couple_member(public.storage_couple_id(name)));

-- 1. Remove write access to the legacy public bucket (reads of a public
--    bucket go through its public URL and are unaffected).
-- 2. Remove any policy that is not restricted to a bucket at all: permissive
--    policies are OR-ed, so an unrestricted one would expose couple-media.
do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname not like 'couple-media:%'
       and (
         (cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
          and (coalesce(qual, '') || coalesce(with_check, '')) like '%memory-images%')
         or (coalesce(qual, '') || coalesce(with_check, '')) not like '%bucket_id%'
       )
  loop
    raise notice 'Dropping storage policy %', pol.policyname;
    execute format('drop policy %I on storage.objects', pol.policyname);
  end loop;
end;
$$;
