// Runs the real iPhone widget script (widget/baobao-widget-ios.js) against a
// small stand-in for Scriptable's API, for every widget size and for the
// error, offline and "link missing" cases. It checks the script runs and
// what text it would draw; how it looks is only visible on a real iPhone.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SOURCE = fs.readFileSync(path.join(root, "widget/baobao-widget-ios.js"), "utf8");
const LINK = "https://example.supabase.co/functions/v1/widget?t=" + "ab".repeat(24) + "&apikey=k";

const SAMPLE = {
  updated_at: "2026-12-07T02:00:00.000Z", timezone: "Asia/Singapore", today: "2026-12-07",
  couple_name: "Bears", together_since: "2026-08-29", days_together: 100,
  me: { name: "Wen", emoji: "🐻" }, partner: { name: "Wu", emoji: "🐼" },
  exercise: {
    me: { name: "Wen", emoji: "🐻", has_goal: true, percent: 75, done: 15, due: 20, left: [{ name: "Sit-ups", left: 5 }] },
    partner: { name: "Wu", emoji: "🐼", has_goal: true, percent: 0, done: 0, due: 10, left: [{ name: "Push-ups", left: 10 }] },
  },
  pet: { name: "Xiaobaobao", mood: "content", mood_label: "✦ Content", happiness: 76, energy: 82, friendship: 12, stage: "Tiny cub", nap_minutes_left: 0 },
  plans: {
    state: "connected", more: 0, partner_sharing: true, free_together: "1:30 pm–7:00 pm",
    next: [{ all_day: false, time: "12:30 pm", title: "Lunch" }, { all_day: false, time: "7:00 pm", title: "Dinner date" }],
    text: "📅 12:30 pm Lunch (+1)", together_text: "💞 Free together 1:30 pm–7:00 pm",
  },
  open_url: "https://example.github.io/baobao-universe/",
  lines: {},
};

function runScript({ family = "medium", runsInWidget = true, respond, source = SOURCE.replace("__BAOBAO_WIDGET_LINK__", LINK), files = new Map() }) {
  const texts = [];
  const result = { texts, widget: null, presented: false, requested: [] };

  class Color { constructor(hex) { this.hex = hex; } static dynamic(light) { return light; } }
  const Font = { systemFont: (s) => ({ s }), boldSystemFont: (s) => ({ s, b: 1 }), semiboldSystemFont: (s) => ({ s, sb: 1 }) };
  class Size { constructor(w, h) { if (!(w >= 0 && h >= 0)) throw new Error(`bad size ${w}x${h}`); this.w = w; this.h = h; } }
  class Stack {
    constructor() { this.children = []; }
    addText(value) { assert.equal(typeof value, "string"); texts.push(value); const t = { text: value }; this.children.push(t); return t; }
    addStack() { const s = new Stack(); this.children.push(s); return s; }
    addSpacer(n) { if (n !== undefined) assert.ok(Number.isFinite(n)); this.children.push({ spacer: n ?? "flex" }); }
    layoutVertically() { this.vertical = true; }
    centerAlignContent() {}
  }
  class ListWidget extends Stack {
    setPadding(...p) { assert.equal(p.length, 4); }
    async presentMedium() { result.presented = true; }
  }
  class Request {
    constructor(url) { this.url = url; result.requested.push(url); }
    async loadJSON() { const r = await respond(this.url); this.response = { statusCode: r.status }; return r.body; }
  }
  const FileManager = { local: () => ({
    cacheDirectory: () => "/cache", joinPath: (a, b) => `${a}/${b}`,
    fileExists: (p) => files.has(p), readString: (p) => files.get(p), writeString: (p, v) => files.set(p, v),
  }) };
  const config = { widgetFamily: runsInWidget ? family : undefined, runsInWidget };
  const Script = { setWidget: (w) => { result.widget = w; }, complete: () => {} };

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction("Color", "Font", "Size", "ListWidget", "Request", "FileManager", "config", "Script", source);
  return run(Color, Font, Size, ListWidget, Request, FileManager, config, Script).then(() => result);
}

const ok = async () => ({ status: 200, body: SAMPLE });

for (const family of ["small", "medium", "large"]) {
  test(`${family} widget draws the summary`, async () => {
    const r = await runScript({ family, respond: ok });
    assert.ok(r.widget, "a widget was set");
    assert.equal(r.widget.url, SAMPLE.open_url, "tapping opens the app");
    assert.ok(r.widget.refreshAfterDate instanceof Date);
    assert.deepEqual(r.requested, [LINK]);
    const all = r.texts.join("\n");
    assert.match(all, /💞 100/);
    assert.match(all, /✦ Content/);
    assert.match(all, /75%/);
    if (family !== "small") {
      assert.match(all, /12:30 pm/);
      assert.match(all, /Lunch/);
      assert.match(all, /Free together 1:30 pm–7:00 pm/);
      assert.match(all, /Wu/);
    }
    if (family === "large") assert.match(all, /Sit-ups: 5 to go/);
  });
}

test("run inside the Scriptable app it shows a medium preview", async () => {
  const r = await runScript({ runsInWidget: false, respond: ok });
  assert.equal(r.presented, true);
});

test("a turned-off link shows the server's message", async () => {
  const r = await runScript({ respond: async () => ({ status: 401, body: { error: "This widget link was turned off or replaced." } }) });
  assert.match(r.texts.join("\n"), /turned off or replaced/);
});

test("offline: the last good update is shown and marked", async () => {
  const files = new Map();
  await runScript({ respond: ok, files });
  const r = await runScript({ respond: async () => { throw new Error("offline"); }, files });
  const all = r.texts.join("\n");
  assert.match(all, /💞 100/);
  assert.match(all, /Offline · last update shown/);
});

test("offline with nothing cached says so", async () => {
  const r = await runScript({ respond: async () => { throw new Error("offline"); } });
  assert.match(r.texts.join("\n"), /No connection right now/);
});

test("a script copied without the link explains what to do", async () => {
  const r = await runScript({ source: SOURCE, respond: ok });
  assert.deepEqual(r.requested, []);
  assert.match(r.texts.join("\n"), /widget link is missing/);
});

test("missing pieces (no pet, no calendar, no anniversary, no partner) still draw", async () => {
  const sparse = { ...SAMPLE, days_together: null, pet: null, partner: null,
    exercise: { me: { name: "Zoe", emoji: "🐻", has_goal: false, percent: null, left: [] }, partner: null },
    plans: { state: "not_connected", next: [], more: 0, text: "📅 Connect a calendar in the app" } };
  for (const family of ["small", "medium", "large"]) {
    const r = await runScript({ family, respond: async () => ({ status: 200, body: sparse }) });
    const all = r.texts.join("\n");
    assert.match(all, /Adopt Xiaobaobao/);
    assert.match(all, /Set your anniversary/);
    if (family !== "small") assert.match(all, /Connect a calendar/);
  }
});
