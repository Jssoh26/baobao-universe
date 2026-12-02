// Adapts a service-role supabase-js client to the rpc(name, args) shape used
// by the bot and reminders. Postgres errors keep their code and hint.
export function createRpc(client) {
  return async function rpc(name, args = {}) {
    const { data, error } = await client.rpc(name, args);
    if (error) {
      const wrapped = new Error(error.message);
      wrapped.code = error.code;
      wrapped.hint = error.hint;
      wrapped.details = error.details;
      throw wrapped;
    }
    return data;
  };
}
