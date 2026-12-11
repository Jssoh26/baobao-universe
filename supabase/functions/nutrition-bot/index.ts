// The food (nutrition) Telegram bot webhook: a second bot, separate from the
// exercise bot. Deploy with JWT verification off (Telegram cannot send a
// Supabase JWT); requests are authenticated by Telegram's secret header.
//   supabase functions deploy nutrition-bot --no-verify-jwt
//
// Secrets (supabase secrets set ...), never in the website code:
//   NUTRITION_BOT_TOKEN       from @BotFather (the food bot, not the exercise bot)
//   NUTRITION_WEBHOOK_SECRET  any long random string, also given to setWebhook
//   NUTRITION_BOT_USERNAME    the bot's username without @ (optional but recommended)
//   ANTHROPIC_API_KEY         for photo estimates and questions (optional: without
//                             it the bot still logs typed numbers)
//   NUTRITION_AI_MODEL        optional, defaults to claude-opus-5-5
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import Anthropic from "npm:@anthropic-ai/sdk@1.15.0";
import { createFoodBot } from "../_shared/food-bot.mjs";
import { createFoodAi, DEFAULT_MODEL } from "../_shared/food-ai.mjs";
import { createWebhookHandler } from "../_shared/telegram-bot.mjs";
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

const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
const ai = createFoodAi({
  client: anthropicKey ? new Anthropic({ apiKey: anthropicKey, timeout: 90_000, maxRetries: 1 }) : null,
  model: Deno.env.get("NUTRITION_AI_MODEL") || DEFAULT_MODEL,
});

const bot = createFoodBot({
  rpc: createRpc(client),
  telegram: createTelegramApi(env("NUTRITION_BOT_TOKEN")),
  ai,
  botUsername: Deno.env.get("NUTRITION_BOT_USERNAME") ?? "",
  appUrl: Deno.env.get("APP_BASE_URL") ?? "",
});

Deno.serve(createWebhookHandler({ bot, secret: env("NUTRITION_WEBHOOK_SECRET") }));
