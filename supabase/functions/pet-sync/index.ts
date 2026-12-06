// Xiaobaobao pet sync. JWT verification is done here (website users) or by
// device token (linked Chrome extensions), so deploy with:
//   supabase functions deploy pet-sync --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { createPetSyncHandler } from "../_shared/pet-sync.mjs";
import { createRpc } from "../_shared/supabase-rpc.mjs";

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const client = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(createPetSyncHandler({
  rpc: createRpc(client),
  authenticateUser: async (jwt: string) => {
    const { data, error } = await client.auth.getUser(jwt);
    return error ? null : data.user?.id ?? null;
  },
}));
