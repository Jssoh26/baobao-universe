// Test harness: talks to the local test database (created by
// supabase/tests/run.sh) exactly the way PostgREST would — as service_role
// for the bot, and as `authenticated` with JWT claims for website users.
import pg from "pg";

export function createHarness() {
  const pool = new pg.Pool({
    host: process.env.PGHOST || "/var/run/postgresql",
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || "postgres",
    database: process.env.TEST_DB || "baobao_test",
    max: 10,
  });

  async function inRole(role, claims, sql, params = []) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : ""]);
      await client.query(`set local role ${role}`);
      const result = await client.query(sql, params);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  // Same contract as supabase/functions/_shared/supabase-rpc.mjs. Like
  // PostgREST, arguments are matched to the function's declared parameter
  // types: jsonb gets JSON, arrays get Postgres arrays.
  const argTypes = new Map();
  async function typesFor(name) {
    if (!argTypes.has(name)) {
      const { rows } = await pool.query(
        `select a.name, a.type from pg_proc p,
           lateral unnest(p.proargnames, p.proargtypes::regtype[]::text[]) as a(name, type)
          where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [name]);
      argTypes.set(name, Object.fromEntries(rows.map((r) => [r.name, r.type])));
    }
    return argTypes.get(name);
  }

  async function rpc(name, args = {}) {
    const types = await typesFor(name);
    const keys = Object.keys(args);
    const cast = (k) => (types[k] ? `::${types[k]}` : "");
    const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}${cast(k)}`).join(", ")}) as r`;
    const values = keys.map((k) => {
      const v = args[k];
      if (v === null || v === undefined) return null;
      if (types[k] === "jsonb" || types[k] === "json") return JSON.stringify(v);
      return v;
    });
    const result = await inRole("service_role", null, sql, values);
    return result.rows[0].r;
  }

  const userIds = new Map();
  async function user(email) {
    if (!userIds.has(email)) {
      const { rows } = await pool.query(
        "insert into auth.users (email) values ($1) on conflict (email) do update set email = excluded.email returning id", [email]);
      userIds.set(email, rows[0].id);
    }
    return userIds.get(email);
  }

  async function asUser(email, sql, params = []) {
    const id = await user(email);
    const result = await inRole("authenticated", { sub: id, role: "authenticated" }, sql, params);
    return result.rows;
  }

  // Like PostgREST: JSON arguments for jsonb parameters stay JSON (a JS
  // array would otherwise be sent as a Postgres array literal).
  async function webRpc(email, name, args = {}) {
    const types = await typesFor(name);
    const keys = Object.keys(args);
    const isJson = (k) => types[k] === "jsonb" || types[k] === "json";
    const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}${isJson(k) ? `::${types[k]}` : ""}`).join(", ")}) as r`;
    const values = keys.map((k) => (isJson(k) && args[k] !== null && args[k] !== undefined ? JSON.stringify(args[k]) : args[k]));
    const rows = await asUser(email, sql, values);
    return rows[0].r;
  }

  // As an anonymous visitor (the `anon` role, no JWT), like the public key alone.
  async function asAnon(sql, params = []) {
    return (await inRole("anon", null, sql, params)).rows;
  }

  return { pool, rpc, user, asUser, asAnon, webRpc, end: () => pool.end() };
}

// Records every Bot API call. `failNext(method)` makes the next call fail.
export function createMockTelegram() {
  const calls = [];
  let messageId = 9000;
  const failures = [];
  return {
    calls,
    failNext(method, times = 1) { for (let i = 0; i < times; i++) failures.push(method); },
    sent() { return calls.filter((c) => c.method === "sendMessage"); },
    lastText() { return this.sent().at(-1)?.payload.text ?? ""; },
    clear() { calls.length = 0; },
    async call(method, payload) {
      calls.push({ method, payload });
      const index = failures.indexOf(method);
      if (index >= 0) {
        failures.splice(index, 1);
        throw new Error(`Telegram ${method} failed: Bad Gateway`);
      }
      return method === "sendMessage" ? { message_id: ++messageId, chat: { id: payload.chat_id } } : true;
    },
  };
}

// Builders for Telegram updates
// Random start: update ids are deduplicated in the database across test runs.
let nextUpdate = 1_000_000 + Math.floor(Math.random() * 1_000_000_000);
let nextMessage = 100;
export const tgUser = (id, first_name, username) => ({ id, is_bot: false, first_name, username });
export const dm = (from) => ({ id: from.id, type: "private", first_name: from.first_name });
export const group = (id, title = "Baobao group") => ({ id, type: "supergroup", title });

export function message({ from, chat, text, caption, video, reply_to_message, date = Math.floor(Date.now() / 1000), message_id }) {
  return {
    message_id: message_id ?? ++nextMessage,
    from, chat, date,
    ...(text !== undefined ? { text } : {}),
    ...(caption !== undefined ? { caption } : {}),
    ...(video ? { video: { file_id: `file-${nextMessage}`, file_unique_id: `uniq-${nextMessage}`, duration: 42 } } : {}),
    ...(reply_to_message ? { reply_to_message } : {}),
  };
}

export const update = (body, update_id = ++nextUpdate) => ({ update_id, ...body });
export const callback = (from, chatMessage, data, id = `cb-${++nextUpdate}`) =>
  update({ callback_query: { id, from, message: chatMessage, data } });
