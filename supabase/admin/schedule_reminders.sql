-- Server-side reminder scheduler. NOT a migration: run once in the Supabase
-- SQL editor after deploying the send-reminders function (docs/TELEGRAM-SETUP.md).
-- Replace the two placeholders first. Both values are stored in Vault, not in
-- the cron job text.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-reminders', 'baobao_reminder_url');
select vault.create_secret('<REMINDER_CRON_SECRET>', 'baobao_reminder_secret');

-- Every 5 minutes. Reminders are claimed once per person per local day, so
-- running often never sends duplicates; it only makes delivery timely.
select cron.schedule(
  'baobao-send-reminders',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'baobao_reminder_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'baobao_reminder_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);

-- Check it:   select * from cron.job_run_details order by start_time desc limit 10;
--             select * from net._http_response order by created desc limit 10;
-- Stop it:    select cron.unschedule('baobao-send-reminders');
