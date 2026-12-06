-- Removes production's unused `pairing_requests` table (the app pairs couples
-- with invite links instead). Decided by the owners in December 2026.
-- It stops, changing nothing, if the table holds any rows.
do $$
declare has_rows boolean;
begin
  if to_regclass('public.pairing_requests') is null then
    return;  -- a fresh database never had it
  end if;
  execute 'select exists (select 1 from public.pairing_requests)' into has_rows;
  if has_rows then
    raise exception 'STOPPED: public.pairing_requests is not empty; not removing it.';
  end if;
end;
$$;

drop table if exists public.pairing_requests;
