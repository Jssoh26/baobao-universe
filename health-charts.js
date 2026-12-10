/* ---------------------------------------------------------------------------
   Health → Trends: calories eaten and burned, protein, days on target and
   weight, by hour (one day), day (a week), week (3 months), month (a year)
   or year. Numbers come from get_health_trends(); this file only draws.

   Colour language (shared with the Today view, validated for colour-blind
   separation): orange = eaten, blue = exercise, purple = protein,
   green = on target, red = over, grey = nothing logged. A missing day is
   drawn as a grey stub and says "not logged": never as zero.
   Uses niceScale, svgEl, barPath and chartTable from exercise-charts.js.
--------------------------------------------------------------------------- */

let trendsRange = "day";
let trendsUser = null;     // null = me
let trendsData = null;
let trendsRequest = null;

const TREND_LABEL = {
  hour: "Hour by hour",
  day: "Daily totals",
  week: "Weekly averages per logged day",
  month: "Monthly averages per logged day",
  year: "Yearly averages per logged day"
};

const tFmt = (value, digits = 0) =>
  value === null || value === undefined ? "—" : Number(value).toLocaleString("en-SG", { maximumFractionDigits: digits });

/* ------------------------------ loading ------------------------------ */

function trendsPeople() {
  const members = healthDay?.members || [];
  return members.length ? members : [{ user_id: null, is_me: true, display_name: "You" }];
}

function fillTrendsPerson() {
  const select = document.getElementById("trendsPerson");
  if (!select) return;
  const people = trendsPeople();
  const wanted = trendsUser || "";
  select.innerHTML = "";
  people.forEach(member => {
    const option = document.createElement("option");
    option.value = member.is_me ? "" : member.user_id;
    option.textContent = member.is_me ? "Me" : (member.display_name || "Partner");
    select.appendChild(option);
  });
  select.value = [...select.options].some(o => o.value === wanted) ? wanted : "";
  select.closest(".trends-who").hidden = people.length < 2;
}

async function loadTrends(range) {
  const host = document.getElementById("trendsCharts");
  if (!host || !window.baobao?.coupleId) return;
  if (range) trendsRange = range;
  const select = document.getElementById("trendsPerson");
  if (select && select.options.length) trendsUser = select.value || null;
  fillTrendsPerson();
  document.querySelectorAll("[data-trend]").forEach(button =>
    button.setAttribute("aria-pressed", String(button.dataset.trend === trendsRange)));

  const request = uiRequestId();
  trendsRequest = request;
  if (!host.querySelector(".trend-block")) uiState(host, "loading", "Loading trends…");
  host.setAttribute("aria-busy", "true");
  const { data, error } = await db.rpc("get_health_trends", { p_range: trendsRange, p_user_id: trendsUser });
  if (trendsRequest !== request) return; // a newer request is on its way
  host.removeAttribute("aria-busy");
  if (error) {
    uiState(host, "error", `Couldn't load trends: ${uiError(error)}`);
    return;
  }
  trendsData = data;
  renderTrends();
}

/* ------------------------------ labels ------------------------------ */

function bucketLabels(bucket, unit) {
  const iso = bucket.start;
  if (unit === "day") return { short: uiDayLabel(iso, { weekday: "short" }), long: uiDayLabel(iso) };
  if (unit === "week") {
    return {
      short: uiDayLabel(iso, { day: "numeric", month: "short" }),
      long: `Week of ${uiDayLabel(iso, { day: "numeric", month: "short", year: "numeric" })}`
    };
  }
  if (unit === "month") {
    return { short: uiDayLabel(iso, { month: "short" }), long: uiDayLabel(iso, { month: "long", year: "numeric" }) };
  }
  return { short: iso.slice(0, 4), long: iso.slice(0, 4) };
}

function hourLabel(hour) {
  const h = hour % 12 || 12;
  return `${h}${hour < 12 ? "am" : "pm"}`;
}

/* ------------------------------ drawing ------------------------------ */

/*
  spec = {
    ariaLabel, unit,
    series: [{ name, color }],
    groups: [{ label, long, values: [number|null], target }],
    stacked, targetName, yFormat, xLabelEvery, height, missingText, table: () => element
  }
  A group whose values are all null is drawn as a grey "not logged" stub.
*/
function renderTrendBars(host, spec) {
  host.innerHTML = "";
  host.classList.add("chart");

  const legend = document.createElement("div");
  legend.className = "chart-legend";
  if (spec.series.length > 1 || spec.targetName) {
    spec.series.forEach(series => {
      const item = document.createElement("span");
      item.className = "chart-legend-item";
      const swatch = document.createElement("span");
      swatch.className = "chart-swatch";
      swatch.style.background = series.color;
      item.append(swatch, document.createTextNode(series.name));
      legend.appendChild(item);
    });
    if (spec.targetName) {
      const item = document.createElement("span");
      item.className = "chart-legend-item";
      const key = document.createElement("span");
      key.className = "chart-goal-key";
      item.append(key, document.createTextNode(spec.targetName));
      legend.appendChild(item);
    }
  }
  if (spec.groups.some(g => g.values.every(v => v === null))) {
    const item = document.createElement("span");
    item.className = "chart-legend-item";
    const key = document.createElement("span");
    key.className = "chart-swatch trend-missing-key";
    item.append(key, document.createTextNode("Not logged"));
    legend.appendChild(item);
  }
  host.appendChild(legend);

  const frame = document.createElement("div");
  frame.className = "chart-frame";
  host.appendChild(frame);

  const width = Math.max(260, Math.round(frame.clientWidth || host.clientWidth || 320));
  const height = spec.height || 190;
  const margin = { top: 10, right: 6, bottom: 24, left: 44 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const n = spec.groups.length;
  const seriesCount = spec.stacked ? 1 : spec.series.length;

  const maxValue = Math.max(0, ...spec.groups.map(g => {
    const values = g.values.map(v => Number(v) || 0);
    return Math.max(spec.stacked ? values.reduce((a, b) => a + b, 0) : Math.max(0, ...values), Number(g.target) || 0);
  }));
  const { top, step } = niceScale(maxValue);
  const y = value => margin.top + plotH - (Math.min(value, top) / top) * plotH;
  const base = margin.top + plotH;

  const band = plotW / n;
  const gap = 2;
  const barW = Math.max(2, Math.min(26, (band * 0.76 - gap * (seriesCount - 1)) / seriesCount));
  const groupW = barW * seriesCount + gap * (seriesCount - 1);

  const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": spec.ariaLabel });
  svg.classList.add("chart-svg");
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

  const describe = group => {
    if (group.values.every(v => v === null)) return [{ text: spec.missingText || "Not logged" }];
    const rows = spec.series.map((series, s) => ({
      color: series.color,
      text: `${group.values[s] === null ? "not logged" : spec.yFormat(group.values[s], true)} ${series.name.toLowerCase()}`
    }));
    if (group.target) rows.push({ text: `${spec.targetName}: ${spec.yFormat(group.target, true)}` });
    if (group.note) rows.push({ text: group.note });
    return rows;
  };

  const showTip = (group, index, hit) => {
    svg.querySelectorAll(".chart-group.active").forEach(g => g.classList.remove("active"));
    hit.parentNode.classList.add("active");
    tip.innerHTML = "";
    const title = document.createElement("div");
    title.className = "chart-tip-title";
    title.textContent = group.long;
    tip.appendChild(title);
    describe(group).forEach(row => {
      const line = document.createElement("div");
      line.className = "chart-tip-row";
      if (row.color) {
        const key = document.createElement("span");
        key.className = "chart-tip-key";
        key.style.background = row.color;
        line.appendChild(key);
      }
      line.appendChild(document.createTextNode(row.text));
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
    const g = svgEl("g", { class: "chart-group" });
    const x0 = margin.left + band * index + (band - groupW) / 2;
    if (group.values.every(v => v === null)) {
      g.appendChild(svgEl("rect", { x: x0, y: base - 3, width: groupW, height: 3, rx: 1.5, class: "trend-missing" }));
    } else if (spec.stacked) {
      let running = 0;
      group.values.forEach((value, s) => {
        const v = Number(value) || 0;
        if (v <= 0) return;
        const yTop = y(running + v);
        const yBottom = y(running);
        // 2px surface gap between stacked segments.
        const h = Math.max(1, yBottom - yTop - (running > 0 ? 2 : 0));
        g.appendChild(svgEl("rect", { x: x0, y: yTop, width: barW, height: h, rx: 2, fill: spec.series[s].color, class: "chart-bar" }));
        running += v;
      });
    } else {
      group.values.forEach((value, s) => {
        const v = Number(value) || 0;
        if (value === null || v <= 0) return;
        const bx = x0 + s * (barW + gap);
        const by = y(v);
        g.appendChild(svgEl("path", { d: barPath(bx, by, barW, base - by), fill: spec.series[s].color, class: "chart-bar" }));
      });
    }
    if (group.target && !spec.stacked) {
      const ty = y(Number(group.target));
      g.appendChild(svgEl("line", { x1: x0 - 2, x2: x0 + barW + 2, y1: ty, y2: ty, class: "chart-goal" }));
    }
    const hit = svgEl("rect", {
      x: margin.left + band * index, y: margin.top, width: band, height: plotH, class: "chart-hit", tabindex: 0,
      "aria-label": `${group.long}: ${describe(group).map(r => r.text).join("; ")}`
    });
    hit.addEventListener("pointerenter", () => showTip(group, index, hit));
    hit.addEventListener("pointerdown", () => showTip(group, index, hit));
    hit.addEventListener("focus", () => showTip(group, index, hit));
    hit.addEventListener("blur", hideTip);
    g.insertBefore(hit, g.firstChild);
    svg.appendChild(g);

    if ((n - 1 - index) % (spec.xLabelEvery || 1) === 0) {
      const label = svgEl("text", { x: margin.left + band * index + band / 2, y: height - 6, class: "chart-tick", "text-anchor": "middle" });
      label.textContent = group.label;
      svg.appendChild(label);
    }
  });
  svg.addEventListener("pointerleave", hideTip);
  frame.append(svg, tip);
  appendTrendTable(host, spec.table);
}

// Weight: one line, broken where nothing was logged.
function renderTrendLine(host, spec) {
  host.innerHTML = "";
  host.classList.add("chart");
  const frame = document.createElement("div");
  frame.className = "chart-frame";
  host.appendChild(frame);
  const width = Math.max(260, Math.round(frame.clientWidth || host.clientWidth || 320));
  const height = 170;
  const margin = { top: 12, right: 10, bottom: 24, left: 44 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const known = spec.points.filter(p => p.value !== null).map(p => Number(p.value));
  const lo = Math.floor(Math.min(...known) - 1);
  const hi = Math.ceil(Math.max(...known) + 1);
  const n = spec.points.length;
  const x = i => margin.left + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = v => margin.top + plotH - ((v - lo) / (hi - lo)) * plotH;

  const svg = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": spec.ariaLabel });
  svg.classList.add("chart-svg");
  const step = Math.max(1, Math.ceil((hi - lo) / 4));
  for (let v = lo; v <= hi; v += step) {
    svg.appendChild(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: y(v), y2: y(v), class: v === lo ? "chart-axis" : "chart-grid" }));
    const label = svgEl("text", { x: margin.left - 6, y: y(v) + 4, class: "chart-tick", "text-anchor": "end" });
    label.textContent = `${v} kg`;
    svg.appendChild(label);
  }
  let path = "";
  spec.points.forEach((p, i) => {
    if (p.value === null) return;
    const prev = spec.points[i - 1];
    path += `${prev && prev.value !== null ? "L" : "M"}${x(i).toFixed(1)},${y(Number(p.value)).toFixed(1)}`;
  });
  svg.appendChild(svgEl("path", { d: path, class: "trend-line" }));
  spec.points.forEach((p, i) => {
    if (p.value !== null) {
      const dot = svgEl("circle", { cx: x(i), cy: y(Number(p.value)), r: 4, class: "trend-dot", tabindex: 0,
        "aria-label": `${p.long}: ${tFmt(p.value, 1)} kg` });
      const title = svgEl("title");
      title.textContent = `${p.long}: ${tFmt(p.value, 1)} kg`;
      dot.appendChild(title);
      svg.appendChild(dot);
    }
    if ((n - 1 - i) % (spec.xLabelEvery || 1) === 0) {
      const label = svgEl("text", { x: x(i), y: height - 6, class: "chart-tick", "text-anchor": "middle" });
      label.textContent = p.label;
      svg.appendChild(label);
    }
  });
  frame.appendChild(svg);
  appendTrendTable(host, spec.table);
}

function appendTrendTable(host, makeTable) {
  if (!makeTable) return;
  const details = document.createElement("details");
  details.className = "chart-table";
  const summary = document.createElement("summary");
  summary.textContent = "Show as a table";
  details.append(summary, makeTable());
  host.appendChild(details);
}

function trendBlock(container, title, subtitle) {
  const block = document.createElement("section");
  block.className = "trend-block";
  const h = document.createElement("h3");
  h.textContent = title;
  block.appendChild(h);
  if (subtitle) {
    const p = document.createElement("p");
    p.className = "home-muted trend-sub";
    p.textContent = subtitle;
    block.appendChild(p);
  }
  const chart = document.createElement("div");
  block.appendChild(chart);
  container.appendChild(block);
  return chart;
}

function kpiTiles(container, tiles) {
  const row = document.createElement("div");
  row.className = "trend-kpis";
  tiles.forEach(tile => {
    const cell = document.createElement("div");
    cell.className = `trend-kpi ${tile.kind || ""}`;
    const value = document.createElement("b");
    value.textContent = tile.value;
    const label = document.createElement("span");
    label.textContent = tile.label;
    cell.append(value, label);
    if (tile.note) {
      const note = document.createElement("small");
      note.textContent = tile.note;
      cell.appendChild(note);
    }
    row.appendChild(cell);
  });
  container.appendChild(row);
}

/* ------------------------------ patterns ------------------------------ */

const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

// Plain-language comparisons between kinds of days. They describe what
// tended to happen together; they never claim a cause.
function trendPatterns(days, isMe) {
  const you = isMe ? "you" : "they";
  const logged = (days || []).filter(d => d.kcal !== null && d.kcal !== undefined);
  const out = [];
  const active = logged.filter(d => d.active);
  const rest = logged.filter(d => !d.active);
  if (active.length >= 3 && rest.length >= 3) {
    const a = mean(active.map(d => Number(d.kcal)));
    const r = mean(rest.map(d => Number(d.kcal)));
    out.push(`On days ${you} exercised (${active.length} days), ${you} ate about ${tFmt(a)} kcal, versus ${tFmt(r)} kcal on other days (${rest.length} days).`);
    const ap = mean(active.filter(d => d.protein_g !== null).map(d => Number(d.protein_g)));
    const rp = mean(rest.filter(d => d.protein_g !== null).map(d => Number(d.protein_g)));
    if (ap !== null && rp !== null && Math.abs(ap - rp) >= 5) {
      out.push(`Protein tended to be ${ap > rp ? "higher" : "lower"} on exercise days (${tFmt(ap)} g vs ${tFmt(rp)} g).`);
    }
  }
  const weekend = logged.filter(d => [0, 6].includes(new Date(`${d.date}T00:00:00`).getDay()));
  const weekday = logged.filter(d => ![0, 6].includes(new Date(`${d.date}T00:00:00`).getDay()));
  if (weekend.length >= 3 && weekday.length >= 3) {
    const we = mean(weekend.map(d => Number(d.kcal)));
    const wd = mean(weekday.map(d => Number(d.kcal)));
    if (Math.abs(we - wd) >= 100) {
      out.push(`Weekends averaged ${tFmt(we)} kcal and weekdays ${tFmt(wd)} kcal.`);
    }
  }
  const withTarget = logged.filter(d => d.budget_kcal);
  if (withTarget.length >= 5) {
    const within = withTarget.filter(d => Number(d.kcal) <= Number(d.budget_kcal) * 1.05).length;
    out.push(`${within} of ${withTarget.length} logged days were within the calorie target.`);
  }
  const weights = (days || []).filter(d => d.weight_kg !== null && d.weight_kg !== undefined);
  if (weights.length >= 2) {
    const change = Number(weights.at(-1).weight_kg) - Number(weights[0].weight_kg);
    const span = Math.round((new Date(weights.at(-1).date) - new Date(weights[0].date)) / 86400000);
    out.push(Math.abs(change) < 0.3
      ? `Weight stayed about the same over ${span} days (${weights.length} weigh-ins).`
      : `Weight went ${change < 0 ? "down" : "up"} ${tFmt(Math.abs(change), 1)} kg over ${span} days (${weights.length} weigh-ins). Day-to-day weight moves with water and food, so look at the trend, not single days.`);
  }
  return out;
}

/* ------------------------------ render ------------------------------ */

function renderTrends() {
  const host = document.getElementById("trendsCharts");
  const rangeLine = document.getElementById("trendsRangeLine");
  if (!host || !trendsData) return;
  host.innerHTML = "";
  const data = trendsData;
  const name = data.is_me ? "You" : (data.display_name || "Your partner");

  if (!data.visible) {
    uiState(host, "empty", `${name} keeps their trends private. They can share them from their Health → Profile tab.`);
    if (rangeLine) rangeLine.textContent = "";
    return;
  }
  if (data.range === "hour") return renderHourTrends(host, data, rangeLine);

  const buckets = data.buckets || [];
  const unit = data.unit;
  const labels = buckets.map(b => bucketLabels(b, unit));
  if (rangeLine) {
    rangeLine.textContent = `${TREND_LABEL[data.range]} · ${uiDayLabel(data.from, { day: "numeric", month: "short", year: "numeric" })} – ${uiDayLabel(data.to, { day: "numeric", month: "short", year: "numeric" })}`;
  }
  const xLabelEvery = unit === "week" ? 3 : unit === "month" ? 2 : 1;
  const summaryVisible = data.can_see?.summary;

  if (summaryVisible) {
    const days = (data.days || []).filter(d => d.date >= data.from);
    const loggedDays = buckets.reduce((s, b) => s + (b.food_days || 0), 0);
    const totalDays = buckets.reduce((s, b) => s + (b.days || 0), 0);
    const activeDays = buckets.reduce((s, b) => s + (b.active_days || 0), 0);
    const eatenAvg = mean(days.filter(d => d.kcal !== null).map(d => Number(d.kcal)));
    const burnedAvg = mean(days.filter(d => d.burned_kcal !== null).map(d => Number(d.burned_kcal)));
    const proteinAvg = mean(days.filter(d => d.protein_g !== null).map(d => Number(d.protein_g)));
    const waterAvg = mean(days.filter(d => d.water_ml !== null).map(d => Number(d.water_ml)));
    const minutes = buckets.reduce((s, b) => s + (Number(b.exercise_min) || 0), 0);
    kpiTiles(host, [
      { kind: "kcal", value: eatenAvg === null ? "—" : `${tFmt(eatenAvg)} kcal`, label: "eaten per logged day", note: `${loggedDays} of ${totalDays} days logged` },
      { kind: "exercise", value: burnedAvg === null ? "—" : `${tFmt(burnedAvg)} kcal`, label: "burned per active day", note: `${activeDays} active day${activeDays === 1 ? "" : "s"}${minutes ? ` · ${tFmt(minutes)} min timed` : ""}` },
      { kind: "protein", value: proteinAvg === null ? "—" : `${tFmt(proteinAvg)} g`, label: "protein per logged day" },
      { kind: "water", value: waterAvg === null ? "—" : `${tFmt(waterAvg)} ml`, label: "water on days logged" }
    ]);

    if (!loggedDays && !activeDays) {
      const empty = document.createElement("div");
      uiState(empty, "empty", data.is_me
        ? "Nothing logged in this period yet. Meals from the Food tab or the food bot will show up here."
        : `${name} hasn't logged anything in this period.`);
      host.appendChild(empty);
    } else {
      const per = unit === "day" ? "" : " (average per logged day)";
      renderTrendBars(trendBlock(host, "Calories eaten and burned", unit === "day" ? null : "Averages over the days that have logs; burned is per active day."), {
        ariaLabel: `Calories eaten and burned${per}`,
        series: [{ name: "Eaten", color: "var(--c-kcal)" }, { name: "Burned", color: "var(--c-exercise)" }],
        targetName: "Calorie target",
        groups: buckets.map((b, i) => ({
          label: labels[i].short, long: labels[i].long,
          values: [b.kcal, b.burned_kcal], target: b.food_days ? b.budget_kcal || b.target_kcal : b.target_kcal,
          note: unit === "day" ? null : `${b.food_days} of ${b.days} days logged · ${b.active_days} active`
        })),
        yFormat: (v, full) => (full ? `${tFmt(v)} kcal` : tFmt(v)),
        xLabelEvery,
        missingText: "Nothing logged: not zero",
        table: () => chartTable(["Period", "Eaten (kcal)", "Burned (kcal)", "Target (kcal)", "Days logged"],
          buckets.map((b, i) => [labels[i].long, tFmt(b.kcal), tFmt(b.burned_kcal), tFmt(b.target_kcal), `${b.food_days} / ${b.days}`]))
      });

      renderTrendBars(trendBlock(host, "Protein"), {
        ariaLabel: `Protein${per}`,
        series: [{ name: "Protein", color: "var(--c-protein)" }],
        targetName: "Protein target",
        groups: buckets.map((b, i) => ({
          label: labels[i].short, long: labels[i].long, values: [b.protein_g], target: b.target_protein_g
        })),
        yFormat: (v, full) => (full ? `${tFmt(v)} g` : `${tFmt(v)}`),
        xLabelEvery,
        table: () => chartTable(["Period", "Protein (g)", "Target (g)", "Days at target"],
          buckets.map((b, i) => [labels[i].long, tFmt(b.protein_g, 1), tFmt(b.target_protein_g), `${b.protein_goal_days} / ${b.food_days}`]))
      });

      const anyTarget = buckets.some(b => (b.on_target_days || 0) + (b.over_days || 0) > 0);
      if (anyTarget) {
        renderTrendBars(trendBlock(host, "Days on target", "Within 5% of the calorie target (including exercise if you count it)."), {
          ariaLabel: "Days within the calorie target, over it, and not logged",
          stacked: true,
          series: [
            { name: "Within target", color: "var(--c-good)" },
            { name: "Over target", color: "var(--c-over)" },
            { name: "Logged, no target", color: "var(--c-kcal)" },
            { name: "Not logged", color: "var(--c-missing)" }
          ],
          groups: buckets.map((b, i) => ({
            label: labels[i].short, long: labels[i].long,
            values: [b.on_target_days, b.over_days, b.no_target_days, b.days - b.food_days]
          })),
          yFormat: (v, full) => (full ? `${tFmt(v)} day${Number(v) === 1 ? "" : "s"}` : tFmt(v)),
          xLabelEvery,
          table: () => chartTable(["Period", "Within", "Over", "No target", "Not logged"],
            buckets.map((b, i) => [labels[i].long, b.on_target_days, b.over_days, b.no_target_days, b.days - b.food_days]))
        });
      }
    }
  }

  const weights = buckets.map((b, i) => ({ label: labels[i].short, long: labels[i].long, value: b.weight_kg ?? null }));
  if (data.can_see?.weight && weights.some(w => w.value !== null)) {
    renderTrendLine(trendBlock(host, "Weight", unit === "day" ? "Optional weigh-ins. Gaps are days without one." : "Average of the weigh-ins in each period."), {
      ariaLabel: "Weight trend",
      points: weights,
      xLabelEvery,
      table: () => chartTable(["Period", "Weight (kg)", "Weigh-ins"],
        buckets.map((b, i) => [labels[i].long, tFmt(b.weight_kg, 1), b.weigh_ins ?? "—"]))
    });
  }

  const patterns = trendPatterns(data.days, data.is_me);
  if (patterns.length) {
    const block = document.createElement("section");
    block.className = "trend-block trend-patterns";
    block.innerHTML = "<h3>Patterns</h3><p class=\"home-muted trend-sub\">What tended to happen together in this period. Patterns aren't causes.</p>";
    const list = document.createElement("ul");
    patterns.forEach(text => {
      const li = document.createElement("li");
      li.textContent = text;
      list.appendChild(li);
    });
    block.appendChild(list);
    host.appendChild(block);
  }
}

function renderHourTrends(host, data, rangeLine) {
  if (rangeLine) rangeLine.textContent = `${TREND_LABEL.hour} · ${uiDayLabel(data.date)}`;
  const day = (data.days || [])[0] || {};
  const hours = data.hours || [];
  kpiTiles(host, [
    { kind: "kcal", value: day.kcal === null || day.kcal === undefined ? "Not logged" : `${tFmt(day.kcal)} kcal`, label: "eaten",
      note: day.budget_kcal ? `target ${tFmt(day.budget_kcal)} kcal` : "no target yet" },
    { kind: "exercise", value: day.burned_kcal === null || day.burned_kcal === undefined ? "—" : `${tFmt(day.burned_kcal)} kcal`, label: "burned" },
    { kind: "protein", value: day.protein_g === null || day.protein_g === undefined ? "—" : `${tFmt(day.protein_g)} g`, label: "protein",
      note: day.target_protein ? `target ${tFmt(day.target_protein)} g` : "" },
    { kind: "water", value: day.water_ml === null || day.water_ml === undefined ? "—" : `${tFmt(day.water_ml)} ml`, label: "water" }
  ]);
  if (!hours.some(h => h.kcal !== null || h.burned_kcal !== null)) {
    const empty = document.createElement("div");
    uiState(empty, "empty", "Nothing logged on this day.");
    host.appendChild(empty);
    return;
  }
  renderTrendBars(trendBlock(host, "Through the day", "When meals and exercise were logged (your couple's time zone)."), {
    ariaLabel: "Calories eaten and burned by hour",
    series: [{ name: "Eaten", color: "var(--c-kcal)" }, { name: "Burned", color: "var(--c-exercise)" }],
    groups: hours.map(h => ({
      label: hourLabel(h.hour), long: `${hourLabel(h.hour)}–${hourLabel((h.hour + 1) % 24)}`,
      values: h.kcal === null && h.burned_kcal === null ? [null, null] : [h.kcal ?? 0, h.burned_kcal ?? 0]
    })),
    yFormat: (v, full) => (full ? `${tFmt(v)} kcal` : tFmt(v)),
    xLabelEvery: 6,
    missingText: "Nothing logged this hour",
    table: () => chartTable(["Hour", "Eaten (kcal)", "Burned (kcal)", "Protein (g)", "Water (ml)"],
      hours.filter(h => h.kcal !== null || h.burned_kcal !== null || h.water_ml !== null)
        .map(h => [hourLabel(h.hour), tFmt(h.kcal), tFmt(h.burned_kcal), tFmt(h.protein_g, 1), tFmt(h.water_ml)]))
  });
}

// Charts measure their width: draw when the Trends tab opens.
document.addEventListener("innertab", event => {
  if (event.detail?.name === "health" && event.detail?.tab === "trends") loadTrends();
});

window.addEventListener("resize", () => {
  if (trendsData && document.getElementById("healthPanelTrends")?.hidden === false) renderTrends();
});
