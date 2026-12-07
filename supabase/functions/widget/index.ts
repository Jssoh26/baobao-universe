// Home-screen widget feed (GET, private widget link token). The token is
// checked here, so deploy with:
//   supabase functions deploy widget --no-verify-jwt
// It reads calendars through the same code as google-calendar, so it needs
// the same secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
// GOOGLE_REDIRECT_URI, TOKEN_ENCRYPTION_KEY, APP_BASE_URL), already set for
// that function.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import ICAL from "npm:ical.js@2.2.1";
import { createCalendarHandler } from "../_shared/google-calendar.mjs";
import { createInProcessCalendar } from "../_shared/widget-calendar.mjs";
import { createWidgetHandler } from "../_shared/widget.mjs";
import { createRpc } from "../_shared/supabase-rpc.mjs";

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const client = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const rpc = createRpc(client);

const calendarEvents = createInProcessCalendar((authenticateUser) => createCalendarHandler({
  rpc,
  fetch,
  authenticateUser,
  config: {
    clientId: env("GOOGLE_CLIENT_ID"),
    clientSecret: env("GOOGLE_CLIENT_SECRET"),
    redirectUri: env("GOOGLE_REDIRECT_URI"),
    encryptionKey: env("TOKEN_ENCRYPTION_KEY"),
    appUrl: env("APP_BASE_URL"),
    ical: ICAL,
  },
}));

Deno.serve(createWidgetHandler({ rpc, calendarEvents, appUrl: env("APP_BASE_URL") }));
