/* Exercise charts: daily reps (7/30 days), monthly trend, calories burned.
   Charts are plain SVG drawn from the stats the database returns. Each has a
   legend, a tooltip on hover/tap/keyboard focus, and a table view, so no
   number depends on colour or on hovering. */

/* ------------------------- calories burned ------------------------- */

// Rough kcal per rep for a ~70 kg person (MET-based estimates). Scaled by body
// weight when one is known. Anything not listed uses the generic value.
const KCAL_PER_REP = {
  pushup: 0.4, kneepushup: 0.25, situp: 0.25, crunch: 0.15, jumpingjack: 0.15, starjump: 0.15,
  squat: 0.35, jumpsquat: 0.6, lunge: 0.35, burpee: 1.0, pullup: 0.9, chinup: 0.9, dip: 0.5,
  mountainclimber: 0.2, legraise: 0.2, highknee: 0.12, calfraise: 0.1, glutebridge: 0.2,
  stepup: 0.3, skip: 0.12, skippingrope: 0.12, jumpingrope: 0.12
};
const KCAL_GENERIC_PER_REP = 0.3;
const KCAL_REFERENCE_KG = 70;

// Same matching as the database: "Push-ups", "pushup", "push ups" are one exercise.
function exerciseSlugJs(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");
}

// Body weight for a member, if the calorie tracker knows it (kg), else null.
function memberWeightKg(userId) {
  const weight = window.baobao?.bodyWeights?.[userId];
  return Number(weight) > 0 ? Number(weight) : null;
}

function kcalForReps(exerciseName, reps, weightKg = null) {
  const perRep = KCAL_PER_REP[exerciseSlugJs(exerciseName)] ?? KCAL_GENERIC_PER_REP;
  return Number(reps || 0) * perRep * ((weightKg || KCAL_REFERENCE_KG) / KCAL_REFERENCE_KG);
}

// [{exercise|name, reps|logged}] → kcal
function kcalForList(list, weightKg = null) {
  return (list || []).reduce((sum, row) =>
    sum + kcalForReps(row.exercise ?? row.name, row.reps ?? row.logged, weightKg), 0);
}

const fmtNum = value => Math.round(Number(value) || 0).toLocaleString("en-SG");
const fmtKcal = value => `~${fmtNum(value)} kcal`;

/* --------------------------- bar chart --------------------------- */

const CHART_SERIES_COLORS = ["var(--chart-mine)", "var(--chart-partner)"];

function niceScale(max, ticks = 4) {
  if (!(max > 0)) return { top: ticks, step: 1 };
  const rough = max / ticks;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= rough) || 10 * power;
  return { top: Math.ceil(max / step) * step, step };
}

const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, String(value)));
  return el;
}

// Bar with a 4px rounded top, square at the baseline.
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/*
  spec = {
    title, ariaLabel,
    series: [{ name }],                       // fixed order: me, then partner
    groups: [{ label, longLabel, faded, values: [{ value, target }] }],
    yFormat(v), tipRows(group) → [{ seriesIndex, strong, note }], tipTitle(group),
    xLabelEvery, showTargets, percent
  }
*/
function renderGroupedBars(host, spec) {
  host.innerHTML = "";
  host.classList.add("chart");

  // Legend (always: two series, or one series + goal marker).
  const legend = document.createElement("div");
  legend.className = "chart-legend";
  spec.series.forEach((series, index) => {
    const item = document.createElement("span");
    item.className = "chart-legend-item";
    const swatch = document.createElement("span");
    swatch.className = "chart-swatch";
    swatch.style.background = CHART_SERIES_COLORS[index];
    item.append(swatch, document.createTextNode(series.name));
    legend.appendChild(item);
  });
  if (spec.showTargets) {
    const item = document.createElement("span");
    item.className = "chart-legend-item";
    const key = document.createElement("span");
    key.className = "chart-goal-key";
    item.append(key, document.createTextNode("Daily goal"));
    legend.appendChild(item);
  }
  if (spec.fadedNote) {
    const note = document.createElement("span");
    note.className = "chart-legend-note";
    note.textContent = spec.fadedNote;
    legend.appendChild(note);
  }
  host.appendChild(legend);

  const frame = document.createElement("div");
  frame.className = "chart-frame";
  host.appendChild(frame);

  const width = Math.max(260, Math.round(frame.clientWidth || host.clientWidth || 320));
  const height = spec.height || 200;
  const margin = { top: 10, right: 6, bottom: 24, left: 40 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const n = spec.groups.length;
  const seriesCount = spec.series.length;

  const maxValue = Math.max(0, ...spec.groups.flatMap(g => g.values.flatMap(v =>
    [Number(v.value) || 0, spec.showTargets ? Number(v.target) || 0 : 0])));
  const { top, step } = spec.percent ? { top: 100, step: 25 } : niceScale(maxValue);
  const y = value => margin.top + plotH - (Math.min(value, top) / top) * plotH;

  const band = plotW / n;
  const gap = 2;
  const barW = Math.max(1.5, Math.min(24, (band * 0.78 - gap * (seriesCount - 1)) / seriesCount));
  const groupW = barW * seriesCount + gap * (seriesCount - 1);

  const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": spec.ariaLabel });
  svg.classList.add("chart-svg");

  // Gridlines + y ticks.
  for (let v = 0; v <= top + 1e-9; v += step) {
    const gy = y(v);
    svg.appendChild(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: gy, y2: gy, class: v === 0 ? "chart-axis" : "chart-grid" }));
    const label = svgEl("text", { x: margin.left - 6, y: gy + 4, class: "chart-tick", "text-anchor": "end" });
    label.textContent = spec.yFormat(v);
    svg.appendChild(label);
  }

  const tip = document.createElement("div");
  tip.className = "chart-tip";
  tip.hidden = true;
  tip.setAttribute("role", "status");

  const showTip = (group, index, hit) => {
    svg.querySelectorAll(".chart-group.active").forEach(g => g.classList.remove("active"));
    hit.parentNode.classList.add("active");
    tip.innerHTML = "";
    const title = document.createElement("div");
    title.className = "chart-tip-title";
    title.textContent = spec.tipTitle(group);
    tip.appendChild(title);
    spec.tipRows(group).forEach(row => {
      const line = document.createElement("div");
      line.className = "chart-tip-row";
      const key = document.createElement("span");
      key.className = "chart-tip-key";
      key.style.background = CHART_SERIES_COLORS[row.seriesIndex];
      const strong = document.createElement("b");
      strong.textContent = row.strong;
      const note = document.createElement("span");
      note.className = "chart-tip-note";
      note.textContent = ` ${spec.series[row.seriesIndex].name}${row.note ? " · " + row.note : ""}`;
      line.append(key, strong, note);
      tip.appendChild(line);
    });
    tip.hidden = false;
    const center = margin.left + band * index + band / 2;
    const tipW = tip.offsetWidth || 180;
    tip.style.left = `${Math.max(0, Math.min(width - tipW, center - tipW / 2))}px`;
    tip.style.top = "0px";
  };
  const hideTip = () => {
    tip.hidden = true;
    svg.querySelectorAll(".chart-group.active").forEach(g => g.classList.remove("active"));
  };

  spec.groups.forEach((group, index) => {
    const g = svgEl("g", { class: `chart-group${group.faded ? " faded" : ""}` });
    const x0 = margin.left + band * index + (band - groupW) / 2;
    group.values.forEach((point, s) => {
      const value = Number(point.value) || 0;
      const bx = x0 + s * (barW + gap);
      if (value > 0) {
        const by = y(value);
        g.appendChild(svgEl("path", { d: barPath(bx, by, barW, margin.top + plotH - by), fill: CHART_SERIES_COLORS[s], class: "chart-bar" }));
      } else if (point.zeroStub) {
        // A real zero (e.g. 0% on time) gets a sliver, so it doesn't look like "no data".
        g.appendChild(svgEl("rect", { x: bx, y: margin.top + plotH - 2, width: barW, height: 2, rx: 1, fill: CHART_SERIES_COLORS[s], class: "chart-bar" }));
      }
      if (spec.showTargets && Number(point.target) > 0) {
        const ty = y(Number(point.target));
        g.appendChild(svgEl("line", { x1: bx - 1, x2: bx + barW + 1, y1: ty, y2: ty, class: "chart-goal" }));
      }
    });
    // Hit target: the whole day/month column, bigger than the bars.
    const hit = svgEl("rect", {
      x: margin.left + band * index, y: margin.top, width: band, height: plotH,
      class: "chart-hit", tabindex: 0, "aria-label": `${spec.tipTitle(group)}: ` +
        spec.tipRows(group).map(r => `${spec.series[r.seriesIndex].name} ${r.strong}${r.note ? ", " + r.note : ""}`).join("; ")
    });
    hit.addEventListener("pointerenter", () => showTip(group, index, hit));
    hit.addEventListener("pointerdown", () => showTip(group, index, hit));
    hit.addEventListener("focus", () => showTip(group, index, hit));
    hit.addEventListener("blur", hideTip);
    g.insertBefore(hit, g.firstChild); // behind the bars, so the highlight never covers them
    svg.appendChild(g);

    if ((n - 1 - index) % (spec.xLabelEvery || 1) === 0) {
      const label = svgEl("text", { x: margin.left + band * index + band / 2, y: height - 6, class: "chart-tick", "text-anchor": "middle" });
      label.textContent = group.label;
      svg.appendChild(label);
    }
  });
  svg.addEventListener("pointerleave", hideTip);

  frame.append(svg, tip);

  // Table view: every number, without hovering.
  if (spec.table) {
    const details = document.createElement("details");
    details.className = "chart-table";
    const summary = document.createElement("summary");
    summary.textContent = "Show as a table";
    details.appendChild(summary);
    details.appendChild(spec.table());
    host.appendChild(details);
  }
}

function chartTable(headers, rows) {
  const wrap = document.createElement("div");
  wrap.className = "weekly-table-wrap";
  const table = document.createElement("table");
  table.className = "weekly-table";
  const head = table.createTHead().insertRow();
  headers.forEach(text => {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = text;
    head.appendChild(th);
  });
  const body = table.createTBody();
  rows.forEach(cells => {
    const tr = body.insertRow();
    cells.forEach((text, i) => {
      const cell = document.createElement(i === 0 ? "th" : "td");
      if (i === 0) cell.scope = "row";
      cell.textContent = text;
      tr.appendChild(cell);
    });
  });
  wrap.appendChild(table);
  return wrap;
}

// Me first, then partner: colour follows the person, never the rank.
function membersMeFirst(members) {
  return [...(members || [])].sort((a, b) => Number(b.is_me) - Number(a.is_me));
}
const personLabel = member => (member.is_me ? "You" : member.display_name || "Partner");

/* ------------------------- daily reps chart ------------------------- */

function renderDailyRepsChart() {
  const host = document.getElementById("statsDailyChart");
  if (!host || !exerciseStats) return;
  const members = membersMeFirst(exerciseStats.members);
  const days = members[0]?.days || [];
  const month = days.length > 10;
  const groups = days.map((day, i) => ({
    date: day.date,
    label: day.in_progress ? "Today"
      : month ? String(new Date(`${day.date}T00:00:00`).getDate())
      : new Date(`${day.date}T00:00:00`).toLocaleDateString("en-SG", { weekday: "short" }),
    faded: day.in_progress,
    values: members.map(m => {
      const d = m.days[i] || {};
      return { value: d.logged || 0, target: d.scheduled ? d.target || 0 : 0, day: d, member: m };
    })
  }));

  renderGroupedBars(host, {
    ariaLabel: `Reps per day over the last ${days.length} days, ${members.map(personLabel).join(" and ")}`,
    series: members.map(m => ({ name: personLabel(m) })),
    groups,
    showTargets: true,
    fadedNote: "Today is lighter: still in progress",
    xLabelEvery: month ? 5 : 1,
    yFormat: v => fmtNum(v),
    tipTitle: group => `${shortDay(group.date)}${group.faded ? " (today)" : ""}`,
    tipRows: group => group.values.map((v, s) => ({
      seriesIndex: s,
      strong: `${fmtNum(v.value)} reps`,
      note: [
        v.day.scheduled ? `goal ${fmtNum(v.day.target)}` : "no goal",
        v.value ? fmtKcal(kcalForList(v.day.exercises, memberWeightKg(v.member.user_id))) : ""
      ].filter(Boolean).join(" · ")
    })),
    table: () => chartTable(
      ["Day", ...members.flatMap(m => [`${personLabel(m)} reps`, `${personLabel(m)} goal`])],
      groups.slice().reverse().map(group => [
        shortDay(group.date) + (group.faded ? " (today)" : ""),
        ...group.values.flatMap(v => [fmtNum(v.value), v.day.scheduled ? fmtNum(v.day.target) : "–"])
      ]))
  });
}

/* ------------------------- monthly trend ------------------------- */

let exerciseMonthly = null;

async function loadExerciseMonthly() {
  const host = document.getElementById("statsMonthly");
  if (!host || !window.baobao?.coupleId) return;
  const { data, error } = await db.rpc("get_exercise_monthly", { p_months: 12 });
  if (error) {
    host.innerHTML = "";
    const p = document.createElement("p");
    p.className = "home-muted";
    p.textContent = `Couldn't load the monthly trend: ${error.message}`;
    host.appendChild(p);
    return;
  }
  exerciseMonthly = data;
  renderMonthlyCharts();
}

const monthLabel = (iso, opts = { month: "short" }) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-SG", opts);

function renderMonthlyCharts() {
  const host = document.getElementById("statsMonthly");
  if (!host || !exerciseMonthly) return;
  const members = membersMeFirst(exerciseMonthly.members);
  const months = members[0]?.months || [];
  host.innerHTML = "";
  if (!months.length) return;

  const anyReps = members.some(m => m.months.some(x => x.reps > 0));
  if (!anyReps) {
    const p = document.createElement("p");
    p.className = "home-muted";
    p.textContent = "No reps logged in the last 12 months yet.";
    host.appendChild(p);
    return;
  }

  const groupsFor = (pick) => months.map((month, i) => ({
    month: month.month,
    label: monthLabel(month.month),
    faded: month.in_progress,
    values: members.map(m => ({ value: pick(m.months[i] || {}), row: m.months[i] || {}, member: m }))
  }));
  const kcalOf = (row, member) => kcalForList(row.by_exercise, memberWeightKg(member.user_id));
  const narrow = (host.clientWidth || 320) < 420;

  const repsTitle = document.createElement("h4");
  repsTitle.className = "stats-subhead";
  repsTitle.textContent = "Reps per month";
  const repsChart = document.createElement("div");
  const rateTitle = document.createElement("h4");
  rateTitle.className = "stats-subhead";
  rateTitle.textContent = "Days on time per month";
  const rateChart = document.createElement("div");
  host.append(repsTitle, repsChart, rateTitle, rateChart);

  const repsGroups = groupsFor(row => row.reps || 0);
  renderGroupedBars(repsChart, {
    ariaLabel: `Reps per month over the last ${months.length} months`,
    series: members.map(m => ({ name: personLabel(m) })),
    groups: repsGroups,
    fadedNote: "This month is lighter: still in progress",
    xLabelEvery: narrow ? 2 : 1,
    yFormat: v => (v >= 10000 ? `${Math.round(v / 1000)}K` : fmtNum(v)),
    tipTitle: group => monthLabel(group.month, { month: "long", year: "numeric" }) + (group.faded ? " (so far)" : ""),
    tipRows: group => group.values.map((v, s) => ({
      seriesIndex: s, strong: `${fmtNum(v.value)} reps`, note: v.value ? fmtKcal(kcalOf(v.row, v.member)) : ""
    })),
    table: () => chartTable(
      ["Month", ...members.flatMap(m => [`${personLabel(m)} reps`, `${personLabel(m)} on time`, `${personLabel(m)} kcal`])],
      repsGroups.slice().reverse().map(group => [
        monthLabel(group.month, { month: "short", year: "numeric" }) + (group.faded ? " (so far)" : ""),
        ...group.values.flatMap(v => [
          fmtNum(v.row.reps),
          v.row.scheduled_days ? `${v.row.on_time_days}/${v.row.scheduled_days} days (${pct(v.row.on_time_rate)})` : "no goal",
          v.row.reps ? fmtKcal(kcalOf(v.row, v.member)) : "–"
        ])
      ]))
  });

  const rateGroups = groupsFor(row => (row.on_time_rate === null || row.on_time_rate === undefined ? 0 : Number(row.on_time_rate) * 100));
  rateGroups.forEach(group => group.values.forEach(v => { v.zeroStub = v.row.scheduled_days > 0; }));
  renderGroupedBars(rateChart, {
    ariaLabel: `Share of days with a goal finished on time, per month`,
    series: members.map(m => ({ name: personLabel(m) })),
    groups: rateGroups,
    percent: true,
    xLabelEvery: narrow ? 2 : 1,
    height: 170,
    yFormat: v => `${v}%`,
    tipTitle: group => monthLabel(group.month, { month: "long", year: "numeric" }) + (group.faded ? " (finished days so far)" : ""),
    tipRows: group => group.values.map((v, s) => ({
      seriesIndex: s,
      strong: v.row.scheduled_days ? pct(v.row.on_time_rate) : "no goal",
      note: v.row.scheduled_days
        ? `${v.row.on_time_days} of ${v.row.scheduled_days} days · avg completion ${pct(v.row.avg_completion)}`
        : ""
    }))
  });
}

/* --------------------------- re-render on resize --------------------------- */

let exerciseChartResizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(exerciseChartResizeTimer);
  exerciseChartResizeTimer = setTimeout(() => {
    if (document.getElementById("exercisePanelStats")?.hidden) return;
    renderDailyRepsChart();
    renderMonthlyCharts();
  }, 150);
});
