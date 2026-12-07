/* In-browser stand-in for supabase-js used ONLY by tests/web/*.cjs.
   It mimics the RPCs and the couple scoping that the real database enforces
   (see supabase/tests for the real RLS tests). Not loaded by the site. */
(() => {
  const state = JSON.parse(localStorage.getItem("mockdb") || "null") || {
    users: { "alice@test": { id: "u-alice", password: "password123" }, "andy@test": { id: "u-andy", password: "password123" } },
    session: null,
    profiles: {},
    couples: {},
    members: [],
    invites: [],
    songs: [{ id: "s1", couple_id: null, title: "Legacy song", youtube_id: "abc", youtube_url: "https://youtu.be/abc", lyrics: "<b>not bold</b>\nline two", created_at: "2026-02-06" }],
    diary_entries: [],
    memories: [],
    monthly_videos: [],
    uploads: []
  };
  const save = () => localStorage.setItem("mockdb", JSON.stringify(state));
  const listeners = [];
  const uid = () => state.session?.user.id || null;
  const coupleOf = id => state.members.find(m => m.user_id === id)?.couple_id || null;
  const rand = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const err = message => ({ data: null, error: { message } });
  const emit = (event) => listeners.forEach(fn => fn(event, state.session));

  const visible = (table, row) => {
    const c = coupleOf(uid());
    if (!c || row.couple_id !== c) return false;
    if (table === "diary_entries") return row.author_id === uid() || row.is_shared || !row.author_id;
    return true;
  };

  function query(table) {
    let op = "select", payload = null, filters = [], order = [];
    const builder = {
      select() { return builder; },
      order(column, options = {}) { order.push([column, options.ascending !== false]); return builder; },
      eq(col, val) { filters.push([col, val]); return builder; },
      insert(rows) { op = "insert"; payload = rows; return builder; },
      update(values) { op = "update"; payload = values; return builder; },
      delete() { op = "delete"; return builder; },
      then(resolve, reject) {
        // With a test binding, the query runs against the real local database
        // as the signed-in user (real row-level security).
        // __anonQueries: signed-out pages (like the original site) query as the anon role.
        const real = window.__dbQuery && (uid() || window.__anonQueries)
          ? window.__dbQuery(uid() ? state.session.user.email : null, { table, op, payload, filters, order })
          : Promise.resolve(run());
        return real.then(resolve, reject);
      }
    };
    function run() {
      if (!uid()) return err("permission denied for table " + table);
      if (table === "couples") {
        const c = state.couples[coupleOf(uid())];
        if (op === "update" && c) { Object.assign(c, payload); save(); return { data: [c], error: null }; }
        return { data: c ? [c] : [], error: null };
      }
      const rows = state[table];
      const match = r => visible(table, r) && filters.every(([k, v]) => r[k] === v);
      const editable = r => table !== "diary_entries" || !r.author_id || r.author_id === uid();
      if (op === "select") return { data: rows.filter(match), error: null };
      if (op === "insert") {
        const out = payload.map(p => ({ id: rand(), created_at: new Date().toISOString(), ...p,
          couple_id: coupleOf(uid()), [table === "diary_entries" ? "author_id" : "created_by"]: uid() }));
        rows.push(...out); save(); return { data: out, error: null };
      }
      if (op === "update") {
        const out = rows.filter(r => match(r) && editable(r));
        out.forEach(r => Object.assign(r, payload, { couple_id: r.couple_id, author_id: r.author_id }));
        save(); return { data: out, error: null };
      }
      if (op === "delete") {
        const out = rows.filter(r => match(r) && editable(r));
        state[table] = rows.filter(r => !out.includes(r)); save(); return { data: out, error: null };
      }
    }
    return builder;
  }

  const rpcs = {
    get_my_space() {
      const c = coupleOf(uid());
      return { data: {
        user_id: uid(),
        profile: state.profiles[uid()] || null,
        couple: c ? state.couples[c] : null,
        members: state.members.filter(m => m.couple_id === c).map(m => ({ ...m, ...state.profiles[m.user_id], is_me: m.user_id === uid() })),
        active_invite: null
      }, error: null };
    },
    upsert_my_profile({ p_display_name, p_avatar_emoji }) {
      state.profiles[uid()] = { id: uid(), display_name: p_display_name, avatar_emoji: p_avatar_emoji || state.profiles[uid()]?.avatar_emoji || "🐻" };
      save(); return { data: state.profiles[uid()], error: null };
    },
    create_couple({ p_name, p_timezone, p_display_name, p_together_since }) {
      if (coupleOf(uid())) return err("You are already in a couple space.");
      rpcs.upsert_my_profile({ p_display_name });
      const id = "c-" + rand().slice(0, 8);
      state.couples[id] = { id, name: p_name, timezone: p_timezone, together_since: p_together_since };
      state.members.push({ couple_id: id, user_id: uid(), joined_at: new Date().toISOString() });
      // Simulate the admin legacy assignment for the first couple.
      state.songs.forEach(s => { s.couple_id = s.couple_id || id; });
      save(); return { data: id, error: null };
    },
    create_couple_invite() {
      const token = rand().slice(0, 32);
      state.invites.push({ token, couple_id: coupleOf(uid()), used: false });
      save(); return { data: [{ invite_id: "i1", token, expires_at: new Date(Date.now() + 72 * 3600e3).toISOString() }], error: null };
    },
    accept_couple_invite({ p_token, p_display_name }) {
      const invite = state.invites.find(i => i.token === p_token);
      if (!invite) return err("This invite link is not valid.");
      if (invite.used) return err("This invite link has already been used.");
      invite.used = true;
      rpcs.upsert_my_profile({ p_display_name });
      state.members.push({ couple_id: invite.couple_id, user_id: uid(), joined_at: new Date().toISOString() });
      save(); return { data: invite.couple_id, error: null };
    },
    revoke_couple_invite() { return { data: null, error: null }; }
  };

  const client = {
    auth: {
      async getSession() { return { data: { session: state.session }, error: null }; },
      onAuthStateChange(fn) { listeners.push(fn); return { data: { subscription: { unsubscribe() {} } } }; },
      async signInWithPassword({ email, password }) {
        const user = state.users[email];
        if (!user || user.password !== password) return err("Invalid login credentials");
        state.session = { user: { id: user.id, email, user_metadata: user.meta || {} } }; save(); emit("SIGNED_IN");
        return { data: { session: state.session }, error: null };
      },
      async signUp({ email, password, options }) {
        state.users[email] = { id: "u-" + rand().slice(0, 6), password, meta: { ...(options?.data || {}) } };
        state.session = { user: { id: state.users[email].id, email, user_metadata: state.users[email].meta } }; save(); emit("SIGNED_IN");
        return { data: { session: state.session }, error: null };
      },
      async signInWithOtp() { return { data: {}, error: null }; },
      async updateUser({ data }) {
        if (!state.session) return err("Not signed in");
        const meta = { ...(state.session.user.user_metadata || {}), ...(data || {}) };
        state.session.user.user_metadata = meta;
        const u = state.users[state.session.user.email]; if (u) u.meta = meta;
        save(); emit("USER_UPDATED"); return { data: { user: state.session.user }, error: null };
      },
      async signOut() { state.session = null; save(); emit("SIGNED_OUT"); return { error: null }; }
    },
    // When a test exposes window.__dbRpc, RPCs run against the real local test
    // database as the signed-in user (see tests/web/phase2-exercise.mjs).
    rpc: async (name, args) => {
      if (!uid()) return err("permission denied for function " + name);
      if (window.__dbRpc) return window.__dbRpc(state.session.user.email, name, args || {});
      return rpcs[name] ? rpcs[name](args || {}) : err(`function public.${name} does not exist`);
    },
    // Edge Functions: forwarded to a real handler when a test exposes __fnInvoke.
    functions: {
      async invoke(name, options = {}) {
        if (!uid()) return err("Please sign in again.");
        if (window.__fnInvoke) return window.__fnInvoke(state.session.user.email, name, options.body || {});
        return err(`Function ${name} is not available in this mock.`);
      }
    },
    from: table => query(table),
    storage: {
      from: bucket => window.__storage ? realStorage(bucket) : ({
        async upload(path) {
          if (bucket !== "couple-media" || !path.startsWith(coupleOf(uid()) + "/")) return err("new row violates row-level security policy");
          state.uploads.push(path); save(); return { data: { path }, error: null };
        },
        async createSignedUrls(paths) {
          return { data: paths.map(path => ({ path, signedUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" })), error: null };
        }
      })
    }
  };

  // Storage backed by the real storage.objects policies (see tests/web/real-backend.mjs).
  function realStorage(bucket) {
    const email = () => state.session?.user.email;
    const toBase64 = async file => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    };
    return {
      async upload(path, file, options = {}) {
        return window.__storage(email(), { op: "upload", bucket, path, base64: await toBase64(file), contentType: options.contentType || file.type });
      },
      createSignedUrl: (path, expiresIn) =>
        window.__storage(email(), { op: "sign", bucket, paths: [path], expiresIn })
          .then(r => (r.error ? r : r.data[0].error ? { data: null, error: { message: r.data[0].error } } : { data: { signedUrl: r.data[0].signedUrl }, error: null })),
      createSignedUrls: (paths, expiresIn) => window.__storage(email(), { op: "sign", bucket, paths, expiresIn }),
      remove: paths => window.__storage(email(), { op: "remove", bucket, paths })
    };
  }

  window.supabase = { createClient: (url, key) => { window.__createClientArgs = [url, key]; return client; } };
  window.__mockdb = state;
})();
