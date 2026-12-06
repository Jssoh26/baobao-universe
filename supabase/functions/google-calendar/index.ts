// Read-only Google Calendar. Website calls are authenticated with the user's
// Supabase JWT (checked here); Google's OAuth redirect hits /callback with a
// single-use state. Calendar links (.ics, e.g. iPhone) are read with ical.js.
// Deploy with:
//   supabase functions deploy google-calendar --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import ICAL from "npm:ical.js@2.2.1";
import { createCalendarHandler } from "../_shared/google-calendar.mjs";
import { createRpc } from "../_shared/supabase-rpc.mjs";

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const client = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(createCalendarHandler({
  rpc: createRpc(client),
  fetch,
  authenticateUser: async (jwt: string) => {
    const { data, error } = await client.auth.getUser(jwt);
    return error ? null : data.user?.id ?? null;
  },
  config: {
    clientId: env("GOOGLE_CLIENT_ID"),
    clientSecret: env("GOOGLE_CLIENT_SECRET"),
    redirectUri: env("GOOGLE_REDIRECT_URI"),
    encryptionKey: env("TOKEN_ENCRYPTION_KEY"),
    appUrl: env("APP_BASE_URL"),
    ical: ICAL,
  },
}));
