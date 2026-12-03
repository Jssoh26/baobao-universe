-- Test fixture: Supabase projects may have the `rls_auto_enable` event trigger
-- (the export only shows its function). Install it so the backup and restore
-- rehearsal covers it.
drop event trigger if exists rls_auto_enable;
create event trigger rls_auto_enable on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();
