// Runs the REAL extension background scripts (settings, life, ai, sync,
// background) in a Node vm with a mock chrome.* API. fetch() to the sync
// endpoint is routed to a handler (e.g. the real pet-sync handler backed by
// the local test database). `online = false` simulates being offline.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "extension");

class Event {
  constructor() { this.handlers = []; }
  addListener(fn) { this.handlers.push(fn); }
  removeListener(fn) { this.handlers = this.handlers.filter((h) => h !== fn); }
  emit(...args) { return Promise.all(this.handlers.map((h) => h(...args))); }
}

export function createExtension({ handler, initialStorage = {}, name = "chrome" }) {
  let data = JSON.parse(JSON.stringify(initialStorage));
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const events = { installed: new Event(), startup: new Event(), message: new Event(), activated: new Event(), updated: new Event(),
                   added: new Event(), removed: new Event(), storage: new Event() };
  // online=false: requests fail before reaching the server.
  // dropResponses=n: the next n requests reach the server, but the reply is lost.
  const sandbox = { online: true, dropResponses: 0, requests: [] };

  const local = {
    async get(input) {
      if (input === undefined || input === null) return clone(data);
      if (typeof input === "string") return { [input]: clone(data[input]) };
      if (Array.isArray(input)) return Object.fromEntries(input.map((k) => [k, clone(data[k])]));
      return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, clone(data[k] ?? v)]));
    },
    async set(obj) {
      const changes = {};
      for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: data[k], newValue: clone(v) }; data[k] = clone(v); }
      await events.storage.emit(changes, "local");
    },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };

  const chrome = {
    runtime: { id: "ext-test", onInstalled: events.installed, onStartup: events.startup, onMessage: events.message },
    storage: { local, session: { get: async () => ({}), set: async () => {} }, onChanged: events.storage },
    permissions: { getAll: async () => ({ origins: [] }), contains: async () => false, onAdded: events.added, onRemoved: events.removed },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {}, registerContentScripts: async () => {}, executeScript: async () => {} },
    tabs: { onActivated: events.activated, onUpdated: events.updated, get: async () => null, query: async () => [], sendMessage: async () => { throw Error("No receiver"); } },
  };

  async function fetchImpl(url, init) {
    sandbox.requests.push({ url, body: JSON.parse(init.body), headers: init.headers });
    if (!sandbox.online) throw new TypeError("Failed to fetch");
    const response = await handler(new Request(url, init));
    if (sandbox.dropResponses > 0) { sandbox.dropResponses--; throw new TypeError("Failed to fetch"); }
    return response;
  }

  const context = vm.createContext({
    chrome, console, URL, Promise, Math, Date, JSON, setTimeout, clearTimeout, Object, Array, Set, Map, Error, TypeError,
    fetch: fetchImpl, crypto: globalThis.crypto, AbortSignal, Request, Response, Headers, structuredClone,
  });
  context.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), context, { filename: `${name}/${f}` });
  };
  context.importScripts("background.js");

  // Sends a runtime message as the popup (no tab) or a content script (tab).
  function send(message, { fromTab = false } = {}) {
    const sender = fromTab ? { id: "ext-test", tab: { id: 1 } } : { id: "ext-test" };
    return new Promise((resolve, reject) => {
      let accepted = false;
      for (const h of events.message.handlers) if (h(message, sender, resolve) === true) accepted = true;
      if (!accepted) reject(new Error(`Message not accepted: ${JSON.stringify(message)}`));
    });
  }

  return {
    sandbox,
    storage: () => clone(data),
    send,
    life: (action, extra = {}, opts) => send({ type: "xb-life", action, ...extra }, opts),
    sync: async (op, extra = {}) => {
      const r = await send({ type: "xb-sync", op, ...extra });
      if (!r.ok) throw new Error(r.error);
      return r.result;
    },
    startup: () => events.startup.emit(),
    idle: () => vm.runInContext("Promise.all([lifeQueue.catch(()=>{}), XiaobaobaoSync.flush().catch(()=>{})])", context),
  };
}
