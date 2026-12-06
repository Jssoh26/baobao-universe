// Called every 5 minutes by pg_cron (see supabase/admin/schedule_reminders.sql).
// Authenticated by `Authorization: Bearer <REMINDER_CRON_SECRET>`.
//   supabase functions deploy send-reminders --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createReminderHandler } from "../_shared/reminders.mjs";
import { createTelegramApi } from "../_shared/telegram-api.mjs";
import { createRpc } from "../_shared/supabase-rpc.mjs";

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const client = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(createReminderHandler({
  rpc: createRpc(client),
  telegram: createTelegramApi(env("TELEGRAM_BOT_TOKEN")),
  secret: env("REMINDER_CRON_SECRET"),
}));
