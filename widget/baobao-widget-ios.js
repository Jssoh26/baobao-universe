// Baobao Universe home-screen widget for iPhone (Scriptable app).
//
// Copy this from Our Space → "📱 Home-screen widget" → "Copy iPhone script":
// your private widget link is filled in for you. Then in Scriptable tap +,
// paste, name it "Baobao Universe", and add a Scriptable widget (small,
// medium or large) to your home screen with this script chosen.
//
// Anyone with the link can see this widget's summary, so don't share it.
// You can turn the link off or replace it on the Our Space page.

const LINK = "__BAOBAO_WIDGET_LINK__";

const C = {
  bg: Color.dynamic(new Color("#faf6f1"), new Color("#1f1915")),
  card: Color.dynamic(new Color("#ffffff"), new Color("#2b231d")),
  text: Color.dynamic(new Color("#2d241e"), new Color("#f4ede5")),
  muted: Color.dynamic(new Color("#6f6158"), new Color("#bcaea3")),
  accent: Color.dynamic(new Color("#8a5226"), new Color("#e0a874")),
  track: Color.dynamic(new Color("#efe5da"), new Color("#3a2f27")),
};

const files = FileManager.local();
const cachePath = files.joinPath(files.cacheDirectory(), "baobao-widget.json");

async function loadData() {
  if (!/^https:\/\//.test(LINK)) {
    return { error: "Copy the script again from Our Space: the widget link is missing." };
  }
  try {
    const request = new Request(LINK);
    request.timeoutInterval = 15;
    const data = await request.loadJSON();
    const status = request.response?.statusCode;
    if (status && status !== 200) return { error: data?.error || `Couldn't load (${status}).` };
    files.writeString(cachePath, JSON.stringify(data));
    return data;
  } catch (error) {
    // Offline: show the last good copy rather than nothing.
    if (files.fileExists(cachePath)) {
      const cached = JSON.parse(files.readString(cachePath));
      cached.stale = true;
      return cached;
    }
    return { error: "No connection right now." };
  }
}

function text(stack, value, { size = 13, weight = "regular", color = C.text, lines = 1, scale = 0.75 } = {}) {
  const t = stack.addText(String(value ?? ""));
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "semibold" ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = lines;
  t.minimumScaleFactor = scale;
  return t;
}

function bar(stack, percent, width) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const outer = stack.addStack();
  outer.size = new Size(width, 6);
  outer.cornerRadius = 3;
  outer.backgroundColor = C.track;
  if (p > 0) {
    const fill = outer.addStack();
    fill.size = new Size(Math.max(6, (width * p) / 100), 6);
    fill.cornerRadius = 3;
    fill.backgroundColor = C.accent;
  }
  outer.addSpacer();
}

function header(stack, data) {
  const row = stack.addStack();
  row.centerAlignContent();
  if (data.days_together == null) {
    text(row, "💞 Set your anniversary in the app", { size: 11, color: C.muted, lines: 2 });
    row.addSpacer();
    return;
  }
  text(row, `💞 ${data.days_together}`, { size: 20, weight: "bold" });
  row.addSpacer(4);
  text(row, data.days_together === 1 ? "day" : "days", { size: 12, color: C.muted });
  row.addSpacer();
}

function exerciseRow(stack, person, width) {
  if (!person) return;
  const row = stack.addStack();
  row.layoutVertically();
  const top = row.addStack();
  text(top, `${person.emoji || "🐻"} ${person.name}`, { size: 12, weight: "semibold" });
  top.addSpacer();
  text(top, person.has_goal ? `${person.percent}%` : "–", { size: 12, weight: "semibold", color: C.accent });
  row.addSpacer(3);
  bar(row, person.percent, width);
}

function petLine(stack, data, size = 12) {
  if (!data.pet) {
    text(stack, "🐻 Adopt Xiaobaobao in the app", { size, color: C.muted });
    return;
  }
  const p = data.pet;
  text(stack, `🐻 ${p.mood_label}`, { size, weight: "semibold" });
  text(stack, `😊${p.happiness}  ⚡${p.energy}  💞${p.friendship}`, { size: size - 1, color: C.muted });
}

function plansBlock(stack, data, max) {
  const plans = data.plans || {};
  if (plans.state !== "connected") {
    text(stack, plans.text || data.lines?.plans || "📅 Calendar unavailable", { size: 12, color: C.muted, lines: 2 });
    return;
  }
  if (!plans.next.length) text(stack, "📅 Nothing else planned today", { size: 12, color: C.muted });
  plans.next.slice(0, max).forEach((item) => {
    const row = stack.addStack();
    text(row, item.time, { size: 12, weight: "semibold", color: C.accent });
    row.addSpacer(6);
    text(row, item.title, { size: 12 });
    row.addSpacer();
  });
  if (plans.next.length > max || plans.more) {
    text(stack, `+${plans.next.length - Math.min(max, plans.next.length) + (plans.more || 0)} more today`, { size: 11, color: C.muted });
  }
  if (plans.together_text) {
    stack.addSpacer(2);
    text(stack, plans.together_text, { size: 11, color: C.muted });
  }
}

function footer(widget, data) {
  if (!data.stale) return;
  widget.addSpacer(2);
  text(widget, "Offline · last update shown", { size: 9, color: C.muted });
}

function build(data, family) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.url = data.open_url || "https://jssoh26.github.io/baobao-universe/";
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  if (data.error) {
    w.setPadding(14, 14, 14, 14);
    text(w, "🐻 Baobao Universe", { size: 13, weight: "bold" });
    w.addSpacer(6);
    text(w, data.error, { size: 12, color: C.muted, lines: 4 });
    return w;
  }

  const ex = data.exercise || {};
  if (family === "small") {
    w.setPadding(12, 12, 12, 12);
    header(w, data);
    w.addSpacer(6);
    petLine(w, data, 11);
    w.addSpacer();
    exerciseRow(w, ex.me, 120);
    footer(w, data);
    return w;
  }

  w.setPadding(14, 14, 14, 14);
  if (family === "medium") {
    const cols = w.addStack();
    const left = cols.addStack();
    left.layoutVertically();
    left.size = new Size(130, 0);
    header(left, data);
    left.addSpacer(6);
    petLine(left, data, 12);
    left.addSpacer();
    exerciseRow(left, ex.me, 120);
    left.addSpacer(6);
    exerciseRow(left, ex.partner, 120);
    cols.addSpacer(14);
    const right = cols.addStack();
    right.layoutVertically();
    text(right, "Today", { size: 11, weight: "semibold", color: C.muted });
    right.addSpacer(4);
    plansBlock(right, data, 3);
    right.addSpacer();
    footer(w, data);
    return w;
  }

  // large (and the in-app preview)
  header(w, data);
  if (data.couple_name) text(w, data.couple_name, { size: 11, color: C.muted });
  w.addSpacer(10);
  petLine(w, data, 14);
  w.addSpacer(12);
  text(w, "Exercise today", { size: 11, weight: "semibold", color: C.muted });
  w.addSpacer(4);
  exerciseRow(w, ex.me, 280);
  if (ex.me?.left?.length) text(w, ex.me.left.map((e) => `${e.name}: ${e.left} to go`).join(" · "), { size: 11, color: C.muted, lines: 2 });
  w.addSpacer(6);
  exerciseRow(w, ex.partner, 280);
  w.addSpacer(12);
  text(w, "Today's plans", { size: 11, weight: "semibold", color: C.muted });
  w.addSpacer(4);
  plansBlock(w, data, 4);
  w.addSpacer();
  footer(w, data);
  return w;
}

const data = await loadData();
const family = config.widgetFamily || "medium";
const widget = build(data, family);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
