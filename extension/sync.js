/* Optional Baobao Universe sync (background service worker only).
   Off until you link this browser with a short-lived code from the website's
   Pet page; Unlink (here or on the website) turns it off again.

   Sent: the pet's game profile, the chosen accessory, care actions.
   Never sent: site permissions, page position, browser preferences, local AI
   credentials, browsing data.

   Care is applied locally at once and queued with a unique action id. The
   queue survives restarts and offline time; the server applies each id once
   and is the source of truth, so several tabs, retries and the website can
   never double-count or overwrite newer progress. */
var XiaobaobaoSync = (() => {
  'use strict';
  const LINK = 'cloudSync', QUEUE = 'cloudQueue', BACKUP = 'profileBeforeSync';
  const SYNCED = ['feed', 'cuddle', 'play', 'nap', 'wake', 'wear'];
  const STALE_MS = 20000, TICK_MS = 55000, MAX_QUEUE = 200;
  let chain = Promise.resolve(), lastTickSent = 0, lifeRunner = fn => fn();

  // background.js passes its serialised life queue so server state and local
  // care never interleave.
  function useLifeRunner(run) { lifeRunner = run; }
  const serial = fn => (chain = chain.catch(() => {}).then(fn));
  const uuid = () => crypto.randomUUID();

  async function link() { return (await chrome.storage.local.get(LINK))[LINK] || null; }
  async function saveLink(value) { await chrome.storage.local.set({ [LINK]: value }); }
  async function queue() { return (await chrome.storage.local.get(QUEUE))[QUEUE] || []; }

  async function request(op, payload = {}, token = null) {
    const cfg = XiaobaobaoConfig.sync;
    const headers = { 'Content-Type': 'application/json', apikey: cfg.apikey };
    if (token) headers['x-device-token'] = token;
    let response;
    try {
      response = await fetch(cfg.endpoint, { method: 'POST', headers, body: JSON.stringify({ op, ...payload }), signal: AbortSignal.timeout(10000) });
    } catch {
      const error = Error('Offline: changes are saved here and will sync later.'); error.offline = true; throw error;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error = Error(data.error || `Sync failed (${response.status}).`); error.status = response.status; error.code = data.code; throw error; }
    return data;
  }

  // Server state is authoritative; queued (not yet acknowledged) local care is
  // replayed on top so nothing you just did flickers away.
  async function adopt(data) {
    if (!data?.life) return;
    await lifeRunner(async () => {
      let life = data.life;
      const pending = await queue();
      for (const a of pending) if (a.type !== 'wear') life = XiaobaobaoLife.transition(life, { type: a.type, food: a.food }).state;
      const wear = [...pending].reverse().find(a => a.type === 'wear');
      await chrome.storage.local.set({ companionProfile: life, accessory: wear ? wear.accessory : data.accessory });
    });
    const current = await link();
    if (current) await saveLink({ ...current, version: data.pet?.version ?? current.version, lastSyncAt: Date.now(), lastError: null });
  }

  async function forget(reason) {
    await chrome.storage.local.remove([LINK, QUEUE]);
    return reason;
  }

  async function handleError(error) {
    if (error.status === 401) { await forget('revoked'); return; }
    const current = await link();
    if (current) await saveLink({ ...current, lastError: error.message });
    if (!error.offline && error.status !== 409) throw error;
  }

  async function pair(code, deviceName) {
    if (!/^[A-Za-z0-9]{8}$/.test(String(code || '').trim())) throw Error('Enter the 8-character code from the Pet page.');
    if (await link()) throw Error('This browser is already linked. Unlink first.');
    const data = await request('pair', { code: code.trim().toUpperCase(), device_name: deviceName || 'Chrome' });
    await saveLink({ token: data.token, deviceId: data.device_id, linkedAt: Date.now(), importDecided: false,
                     version: data.pet?.version ?? null, cloudPet: data.pet ? data.pet.view.profile : null, lastSyncAt: Date.now() });
    await chrome.storage.local.set({ [QUEUE]: [] });
    return { cloudPet: data.pet ? data.pet.view : null };
  }

  // One-time choice after linking. 'imported' / 'start_fresh' when no cloud
  // pet exists; 'keep_cloud' / 'use_extension' when one does.
  async function choose(choice) {
    return serial(async () => {
      const current = await link();
      if (!current) throw Error('Link this browser first.');
      if (current.importDecided) throw Error('Already chosen. Unlink and link again to choose again.');
      const local = await chrome.storage.local.get(['companionProfile', 'accessory', BACKUP]);
      const profile = XiaobaobaoLife.normalize(local.companionProfile || null);
      const data = await request('import', { choice, profile, accessory: local.accessory || 'crown', expected_version: current.version }, current.token);
      // Keep one local backup of this browser's pet before it follows the cloud.
      if (!local[BACKUP]) await chrome.storage.local.set({ [BACKUP]: { savedAt: Date.now(), profile, accessory: local.accessory || 'crown' } });
      await saveLink({ ...current, importDecided: true, cloudPet: null });
      await adopt(data);
      return data.pet?.view || null;
    });
  }

  async function unlink() {
    return serial(async () => {
      const current = await link();
      if (current) { try { await request('unlink', {}, current.token); } catch {} }
      await forget('unlinked');
    });
  }

  async function enqueue(action) {
    const current = await link();
    if (!current?.importDecided || !SYNCED.includes(action.type)) return;
    const items = await queue();
    items.push({ action_id: uuid(), type: action.type, food: action.food, accessory: action.accessory, at: Date.now() });
    await chrome.storage.local.set({ [QUEUE]: items.slice(-MAX_QUEUE) });
    flush().catch(() => {});
  }

  function flush() {
    return serial(async () => {
      const current = await link();
      if (!current?.importDecided) return;
      const pending = await queue();
      if (!pending.length) return refreshNow(current);
      const batch = pending.slice(0, 50);
      try {
        const data = await request('action', { actions: batch.map(({ at, ...a }) => a) }, current.token);
        const acked = new Set(data.results.map(r => r.action_id));
        await chrome.storage.local.set({ [QUEUE]: (await queue()).filter(a => !acked.has(a.action_id)) });
        await adopt(data);
      } catch (error) { await handleError(error); }
    });
  }

  async function refreshNow(current) {
    try { await adopt(await request('state', {}, current.token)); } catch (error) { await handleError(error); }
  }

  // Popup opens force a refresh; tabs refresh when the copy is older than 20 s.
  async function refresh(force = false) {
    const current = await link();
    if (!current?.importDecided) return;
    if (!force && current.lastSyncAt && Date.now() - current.lastSyncAt < STALE_MS) return;
    const pending = await queue();
    if (pending.length) return flush();
    return serial(() => refreshNow(current));
  }

  // Visible-time ticks keep energy, meals and naps moving in the cloud too.
  // Best effort, at most about once a minute, never queued while offline.
  async function tick(action) {
    const current = await link();
    if (!current?.importDecided || Date.now() - lastTickSent < TICK_MS) return;
    lastTickSent = Date.now();
    serial(async () => {
      try {
        const data = await request('action', { actions: [{ action_id: uuid(), type: 'tick', elapsedMs: action.elapsedMs, autonomy: action.autonomy, busy: action.busy }] }, current.token);
        await adopt(data);
      } catch (error) { await handleError(error).catch(() => {}); }
    });
  }

  async function status() {
    const current = await link();
    if (!current) return { linked: false };
    return { linked: true, importDecided: current.importDecided, linkedAt: current.linkedAt, lastSyncAt: current.lastSyncAt,
             lastError: current.lastError || null, pending: (await queue()).length, cloudPet: current.cloudPet || null };
  }

  return Object.freeze({ useLifeRunner, pair, choose, unlink, enqueue, flush, refresh, tick, status, isLinked: async () => Boolean((await link())?.importDecided) });
})();
