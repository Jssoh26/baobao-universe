// Telegram webhook. Deploy with JWT verification off (Telegram cannot send a
// Supabase JWT); requests are authenticated by Telegram's secret header.
//   supabase functions deploy telegram-webhook --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createBot, createWebhookHandler } from "../_shared/telegram-bot.mjs";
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

const bot = createBot({
  rpc: createRpc(client),
  telegram: createTelegramApi(env("TELEGRAM_BOT_TOKEN")),
  botUsername: Deno.env.get("TELEGRAM_BOT_USERNAME") ?? "",
  appUrl: Deno.env.get("APP_BASE_URL") ?? "",
});

Deno.serve(createWebhookHandler({ bot, secret: env("TELEGRAM_WEBHOOK_SECRET") }));
