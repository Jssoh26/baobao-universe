// Connects the browser tests' mock Supabase client to the REAL local test
// database: table queries run as the signed-in user (row-level security
// applies), and storage uploads/signing/removal go through the real
// storage.objects policies. Signed URLs are served by the test web server,
// and only for objects the requesting user can see — like Supabase Storage.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";

// Dates as 'YYYY-MM-DD', timestamps as ISO strings (what PostgREST returns).
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString());
pg.types.setTypeParser(1114, (v) => new Date(`${v}Z`).toISOString());

const TABLES = new Set(["songs", "diary_entries", "memories", "monthly_videos", "couples", "music_preferences"]);
const ident = (name) => {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`Bad identifier ${name}`);
  return name;
};

export function createRealBackend(h, root) {
  const objects = new Map(); // `${bucket}/${path}` -> { bytes, contentType }
  const signed = new Map();  // token -> { key, expires }
  let baseUrl = "";

  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg" };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/__signed/")) {
      const entry = signed.get(url.pathname.slice(10));
      const object = entry && entry.expires > Date.now() ? objects.get(entry.key) : null;
      if (!object) { res.writeHead(400, { "Content-Type": "application/json" }); return res.end('{"error":"InvalidJWT"}'); }
      const total = object.bytes.length;
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
        res.writeHead(206, { "Content-Type": object.contentType, "Content-Range": `bytes ${start}-${end}/${total}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
        return res.end(object.bytes.subarray(start, end + 1));
      }
      res.writeHead(200, { "Content-Type": object.contentType, "Accept-Ranges": "bytes", "Content-Length": total });
      return res.end(object.bytes);
    }
    const file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });

  async function query(email, { table, op, payload, filters = [], order = [] }) {
    try {
      if (!TABLES.has(table)) throw new Error(`Table ${table} is not available in this test backend`);
      const t = `public.${ident(table)}`;
      const params = [];
      const where = filters.length
        ? " where " + filters.map(([column, value]) => { params.push(value); return `${ident(column)} = $${params.length}`; }).join(" and ")
        : "";
      if (op === "select") {
        const orderBy = order.length ? " order by " + order.map(([c, asc]) => `${ident(c)} ${asc ? "asc" : "desc"}`).join(", ") : "";
        const sql = `select * from ${t}${where}${orderBy}`;
        return { data: email ? await h.asUser(email, sql, params) : await h.asAnon(sql, params), error: null };
      }
      if (op === "insert") {
        const out = [];
        for (const row of [].concat(payload)) {
          const cols = Object.keys(row).map(ident).join(", ");
          const sql = `insert into ${t} (${cols}) select ${cols} from json_populate_record(null::${t}, $1::json) returning *`;
          out.push(...(email ? await h.asUser(email, sql, [JSON.stringify(row)]) : await h.asAnon(sql, [JSON.stringify(row)])));
        }
        return { data: out, error: null };
      }
      if (op === "update") {
        const cols = Object.keys(payload).map(ident);
        params.push(JSON.stringify(payload));
        const set = cols.length === 1
          ? `${cols[0]} = (select ${cols[0]} from json_populate_record(null::${t}, $${params.length}::json))`
          : `(${cols.join(", ")}) = (select ${cols.join(", ")} from json_populate_record(null::${t}, $${params.length}::json))`;
        const sql = `update ${t} set ${set}${where} returning *`;
        return { data: email ? await h.asUser(email, sql, params) : await h.asAnon(sql, params), error: null };
      }
      if (op === "delete") {
        const sql = `delete from ${t}${where} returning *`;
        return { data: email ? await h.asUser(email, sql, params) : await h.asAnon(sql, params), error: null };
      }
      throw new Error(`Unsupported op ${op}`);
    } catch (error) {
      return { data: null, error: { message: error.message, code: error.code } };
    }
  }

  async function storage(email, { op, bucket, path: objectPath, paths, base64, contentType }) {
    try {
      if (op === "upload") {
        await h.asUser(email, "insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, auth.uid(), $3)",
          [bucket, objectPath, JSON.stringify({ mimetype: contentType })]);
        objects.set(`${bucket}/${objectPath}`, { bytes: Buffer.from(base64, "base64"), contentType: contentType || "application/octet-stream" });
        return { data: { path: objectPath }, error: null };
      }
      if (op === "sign") {
        const visible = new Set((await h.asUser(email, "select name from storage.objects where bucket_id = $1 and name = any($2)", [bucket, paths])).map((r) => r.name));
        return {
          data: paths.map((p) => {
            if (!visible.has(p)) return { path: p, signedUrl: null, error: "Object not found" };
            const token = crypto.randomBytes(16).toString("hex");
            signed.set(token, { key: `${bucket}/${p}`, expires: Date.now() + 3600e3 });
            return { path: p, signedUrl: `${baseUrl}/__signed/${token}`, error: null };
          }),
          error: null,
        };
      }
      if (op === "remove") {
        const removed = await h.asUser(email, "delete from storage.objects where bucket_id = $1 and name = any($2) returning name", [bucket, paths]);
        for (const r of removed) objects.delete(`${bucket}/${r.name}`);
        return { data: removed, error: null };
      }
      throw new Error(`Unsupported storage op ${op}`);
    } catch (error) {
      return { data: null, error: { message: error.message } };
    }
  }

  // opts.signedOut: start with no session; opts.metadata: user_metadata.
  async function wire(context, email, opts = {}) {
    await context.route("https://cdn.jsdelivr.net/**", (route) =>
      route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(root, "tests/web/mock-supabase.js"), "utf8") }));
    await context.route("https://www.youtube.com/**", (route) => route.fulfill({ body: "" }));
    await context.exposeBinding("__dbRpc", async (_s, userEmail, name, args) => {
      try { return { data: await h.webRpc(userEmail, name, args), error: null }; }
      catch (error) { return { data: null, error: { message: error.message, hint: error.hint ?? null } }; }
    });
    await context.exposeBinding("__dbQuery", (_s, userEmail, request) => query(userEmail, request));
    await context.exposeBinding("__storage", (_s, userEmail, request) => storage(userEmail, request));
    await context.addInitScript(([e, o]) => {
      const session = o.signedOut ? null : { user: { id: "mock", email: e, user_metadata: o.metadata || {} } };
      localStorage.setItem("mockdb", JSON.stringify({ users: {}, session, profiles: {}, couples: {},
        members: [], invites: [], songs: [], diary_entries: [], memories: [], monthly_videos: [], uploads: [] }));
    }, [email, { signedOut: Boolean(opts.signedOut), metadata: opts.metadata || null }]);
  }

  return {
    server,
    objects,
    async listen() {
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      return `${baseUrl}/index.html`;
    },
    wire,
    close: () => server.close(),
  };
}

// A short mono 16-bit PCM WAV tone, so tests play real audio.
export function wavTone(seconds = 6, frequency = 440, sampleRate = 8000) {
  const samples = seconds * sampleRate;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0); buffer.writeUInt32LE(36 + samples * 2, 4); buffer.write("WAVE", 8);
  buffer.write("fmt ", 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 8000), 44 + i * 2);
  return buffer;
}
