/* ---------------------------------------------------------------------------
   Read-only calendars: Google (OAuth) and calendar links (.ics, e.g. an
   iPhone/iCloud calendar). The google-calendar Edge Function holds the
   tokens and links and decides what a partner may see on every request;
   this page only renders what it is given. Times are shown in this device's
   time zone; all-day events keep their calendar dates. "Free together" is
   worked out here, from my own events and what my partner already shares.
--------------------------------------------------------------------------- */

const calendarState = {
  status: null,
  tab: "mine",
  from: null,        // YYYY-MM-DD, first day shown
  days: 7,
  events: null,
  pendingMessage: null
};

function calEl(id) {
  return document.getElementById(id);
}

function calSay(message, isError = false) {
  const element = calEl("calStatus");
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

async function calInvoke(body) {
  const { data, error } = await db.functions.invoke("google-calendar", { body });
  if (error) {
    let message = error.message || "Google Calendar is not available right now.";
    try {
      const payload = await error.context?.json?.();
      if (payload?.error) message = payload.error;
    } catch {}
    throw new Error(message);
  }
  return data;
}

// Returning from Google: #calendar=connected or #calendar=error&reason=…
(function captureCalendarReturn() {
  const match = location.hash.match(/^#calendar=(connected|error)(?:&reason=([a-z_]+))?/);
  if (!match) return;
  const reasons = {
    scopes: "Google Calendar wasn't connected: please allow both read-only permissions on Google's screen.",
    expired: "That sign-in took too long or was already used. Please try connecting again.",
    access_denied: "Connection cancelled on Google's screen.",
    exchange: "Google didn't confirm the connection. Please try again.",
    api_disabled: "Google refused: the Google Calendar API isn't turned on for this app's Google Cloud project (if it was just turned on, wait 5 minutes and try again).",
    list: "Google didn't let Baobao Universe read your calendar list. Please try again in a minute."
  };
  calendarState.pendingMessage = match[1] === "connected"
    ? ["Google Calendar connected. Choose which calendars to show, and whether to share.", false]
    : [reasons[match[2]] || "Google Calendar couldn't be connected. Please try again.", true];
  history.replaceState(null, "", location.pathname + location.search);
})();

function partnerName() {
  return calendarState.status?.partner_name || "Partner";
}

async function loadCalendar() {
  if (!window.baobao?.coupleId) return;
  try {
    calendarState.status = await calInvoke({ op: "status" });
  } catch (error) {
    calSay(error.message, true);
    return;
  }
  renderCalendarStatus();
  if (calendarState.pendingMessage) {
    const [message, isError] = calendarState.pendingMessage;
    calendarState.pendingMessage = null;
    goTo(9);
    calSay(message, isError);
  }
}

function calendarRowHtml({ id, color, label, note, mode, selected, extra = "" }) {
  return `
      <label class="checkbox-row" for="${id}">
        <input type="checkbox" id="${id}" data-field="selected" ${selected ? "checked" : ""}>
        <span class="cal-dot" style="background:${escapeHtmlAttribute(color || "#a78bfa")}"></span>
        <span>${escapeHtml(label)}${note ? ` <span class="home-muted">${note}</span>` : ""}</span>
      </label>
      <label class="cal-share-select">
        <span class="visually-hidden">What ${escapeHtml(partnerName())} sees from ${escapeHtml(label || "this calendar")}</span>
        <select data-field="share_mode">
          <option value="none" ${mode === "none" ? "selected" : ""}>${escapeHtml(partnerName())} sees nothing</option>
          <option value="busy" ${mode === "busy" ? "selected" : ""}>Busy times only</option>
          <option value="details" ${mode === "details" ? "selected" : ""}>Event details</option>
        </select>
      </label>${extra}`;
}

function renderCalendarStatus() {
  const status = calendarState.status;
  const name = partnerName();
  calEl("calTabPartner").textContent = `${name}'s schedule`;
  calEl("calShareLabel").textContent = `Share with ${name}`;
  calEl("calPreviewButton").textContent = `👀 Preview what ${name} sees`;
  calEl("calPreviewTitle").textContent = `What ${name} sees`;

  const links = status?.links || [];
  const needsReconnect = status?.connected && status.status !== "active";
  calEl("calConnectCard").hidden = Boolean(status?.connected && !needsReconnect);
  calEl("calConnectTitle").textContent = needsReconnect ? "Reconnect Google Calendar" : "Connect your Google Calendar";
  calEl("calConnectButton").textContent = needsReconnect ? "🔄 Reconnect" : "📅 Connect Google Calendar";
  if (needsReconnect) {
    calEl("calConnectText").textContent =
      "Google no longer accepts Baobao Universe's access (it may have been removed in your Google account). Nothing from Google is shown or shared until you reconnect; your settings are kept.";
  }

  const hasAny = Boolean(status?.connected || links.length);
  calEl("calSettingsCard").hidden = !hasAny;
  calEl("calGoogleDisconnect").hidden = !status?.connected;
  if (!hasAny) return;
  const parts = [];
  if (status.connected) parts.push(status.google_account ? `Google: ${status.google_account}` : "Google connected");
  if (links.length) parts.push(`${links.length} calendar link${links.length === 1 ? "" : "s"}`);
  calEl("calAccount").textContent = parts.join(" · ");
  calEl("calShareToggle").checked = status.share_with_partner;

  const list = calEl("calCalendarList");
  list.innerHTML = "";
  (status.calendars || []).forEach(cal => {
    const row = document.createElement("div");
    row.className = "cal-calendar-row";
    row.dataset.kind = "google";
    row.dataset.calendarId = cal.calendar_id;
    const id = `cal-show-${btoa(unescape(encodeURIComponent(cal.calendar_id))).replace(/[^A-Za-z0-9]/g, "")}`;
    row.innerHTML = calendarRowHtml({
      id, color: cal.color, label: cal.summary || cal.calendar_id, note: cal.is_primary ? "(main)" : "",
      mode: cal.share_mode, selected: cal.selected
    });
    list.appendChild(row);
  });
  links.forEach(link => {
    const row = document.createElement("div");
    row.className = "cal-calendar-row" + (link.status === "broken" ? " broken" : "");
    row.dataset.kind = "link";
    row.dataset.linkId = link.link_id;
    const note = link.status === "broken" ? "⚠️ link stopped working: remove it and add the new one" : "🔗 link";
    row.innerHTML = calendarRowHtml({
      id: `cal-link-${link.link_id}`, color: link.color, label: link.name, note: escapeHtml(note),
      mode: link.share_mode, selected: link.selected,
      extra: `<button type="button" class="cal-remove-link" aria-label="Remove ${escapeHtmlAttribute(link.name)}">Remove</button>`
    });
    row.querySelector(".cal-remove-link").onclick = () => removeCalendarLink(link.link_id, link.name);
    list.appendChild(row);
  });
}

async function addCalendarLink() {
  const url = calEl("calLinkUrl").value.trim();
  if (!url) {
    calSay("Paste the calendar link first.", true);
    return;
  }
  const button = calEl("calLinkButton");
  button.disabled = true;
  calSay("Checking the calendar link…");
  try {
    calendarState.status = await calInvoke({ op: "link_add", url, name: calEl("calLinkName").value.trim() });
    calEl("calLinkUrl").value = "";
    calEl("calLinkName").value = "";
    renderCalendarStatus();
    calSay(`Calendar added. It's private until you turn on "Share with ${partnerName()}" below.`);
    await loadCalendarEvents();
  } catch (error) {
    calSay(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function removeCalendarLink(linkId, name) {
  if (!confirm(`Remove "${name}"? Its events disappear from Baobao Universe at once, for ${partnerName()} too.`)) return;
  try {
    calendarState.status = await calInvoke({ op: "link_remove", link_id: linkId });
    renderCalendarStatus();
    calSay(`Removed "${name}". To stop the link everywhere, also turn off Public Calendar for it on the iPhone.`);
    await loadCalendarEvents();
  } catch (error) {
    calSay(error.message, true);
  }
}

async function connectGoogleCalendar() {
  try {
    const { url } = await calInvoke({ op: "connect_start" });
    location.assign(url);
  } catch (error) {
    calSay(error.message, true);
  }
}

async function saveCalendarSettings() {
  const rows = [...document.querySelectorAll(".cal-calendar-row")];
  const choice = row => ({
    selected: row.querySelector('[data-field="selected"]').checked,
    share_mode: row.querySelector('[data-field="share_mode"]').value
  });
  const calendars = rows.filter(row => row.dataset.kind === "google").map(row => ({ calendar_id: row.dataset.calendarId, ...choice(row) }));
  const links = rows.filter(row => row.dataset.kind === "link").map(row => ({ link_id: row.dataset.linkId, ...choice(row) }));
  try {
    calendarState.status = await calInvoke({ op: "update", share_with_partner: calEl("calShareToggle").checked, calendars, links });
    renderCalendarStatus();
    calSay(calendarState.status.share_with_partner
      ? `Saved. ${partnerName()} can now see what each calendar allows.`
      : `Saved. Nothing is shared with ${partnerName()}.`);
    calEl("calPreview").hidden = true;
    await loadCalendarEvents();
  } catch (error) {
    calSay(error.message, true);
  }
}

async function previewPartnerView() {
  try {
    const { preview } = await calInvoke({ op: "preview", from: currentFrom(), days: calendarState.days });
    calEl("calPreview").hidden = false;
    renderAgenda(calEl("calPreviewAgenda"), preview, { partnerView: true, previewOfMine: true });
  } catch (error) {
    calSay(error.message, true);
  }
}

async function disconnectGoogleCalendar() {
  if (!confirm(`Disconnect Google Calendar? Access is revoked at Google, stored data is deleted, and ${partnerName()} immediately stops seeing your schedule.`)) return;
  try {
    await calInvoke({ op: "disconnect" });
    calendarState.status = await calInvoke({ op: "status" });
    renderCalendarStatus();
    calSay("Disconnected. Nothing from your Google account is kept.");
    await loadCalendarEvents();
  } catch (error) {
    calSay(error.message, true);
  }
}

/* ---------------------------- schedule ---------------------------- */

function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function addIsoDays(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  return localIsoDate(new Date(y, m - 1, d + days));
}

function currentFrom() {
  return calendarState.from || localIsoDate();
}

function moveCalendarWeek(direction) {
  calendarState.from = direction === 0 ? localIsoDate() : addIsoDays(currentFrom(), direction * 7);
  loadCalendarEvents();
}

function setCalendarTab(tab) {
  calendarState.tab = tab;
  calEl("calTabMine").setAttribute("aria-selected", String(tab === "mine"));
  calEl("calTabPartner").setAttribute("aria-selected", String(tab === "partner"));
  calEl("calTabTogether").setAttribute("aria-selected", String(tab === "together"));
  calEl("calTogetherControls").hidden = tab !== "together";
  if (tab === "together") fillTogetherControls();
  renderSchedule();
}

async function loadCalendarEvents() {
  if (!window.baobao?.coupleId) return;
  try {
    calendarState.events = await calInvoke({ op: "events", from: currentFrom(), days: calendarState.days });
  } catch (error) {
    calSay(error.message, true);
    return;
  }
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const coupleTz = calendarState.events.window.timezone;
  calEl("calTzLine").textContent = deviceTz === coupleTz
    ? `Read-only, from your calendars · times in ${deviceTz}`
    : `Read-only, from your calendars · times in ${deviceTz} (this device); days follow ${coupleTz}`;
  if (calendarState.events.mine.state === "needs_reconnect" && calendarState.status?.status === "active") {
    await loadCalendar();
  }
  renderSchedule();
}

function renderSchedule() {
  const data = calendarState.events;
  if (!data) return;
  const from = data.window.from;
  const to = addIsoDays(from, data.window.days - 1);
  calEl("calRangeLine").textContent = `${formatCalDay(from)} – ${formatCalDay(to)}`;
  if (calendarState.tab === "together") {
    renderTogether(calEl("calAgenda"));
    return;
  }
  const view = calendarState.tab === "mine" ? data.mine : data.partner;
  renderAgenda(calEl("calAgenda"), view, { partnerView: calendarState.tab === "partner" });
  const notes = [];
  if (calendarState.tab === "mine" && view.google_needs_reconnect) notes.push("Google Calendar needs reconnecting: its events aren't shown.");
  if (calendarState.tab === "mine" && view.link_problems?.length) notes.push(`Couldn't read ${view.link_problems.join(", ")} right now.`);
  if (notes.length) calEl("calAgenda").insertAdjacentHTML("afterbegin", `<p class="cal-note">⚠️ ${escapeHtml(notes.join(" "))}</p>`);
}

function formatCalDay(iso, options = { weekday: "short", day: "numeric", month: "short" }) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", options);
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" });
}

function emptyMessage(view, partnerView, previewOfMine) {
  const name = partnerName();
  const messages = {
    not_connected: partnerView ? (previewOfMine ? "Nothing: you're not connected." : `${name} hasn't connected a calendar.`) : "Connect Google Calendar or add your iPhone calendar link (below) to see your schedule here.",
    not_sharing: previewOfMine ? `Nothing: sharing with ${name} is off.` : `${name} hasn't shared their calendar with you.`,
    unavailable: `${name}'s calendar needs reconnecting on their side.`,
    needs_reconnect: "Reconnect Google Calendar to see your schedule.",
    no_partner: "Your partner hasn't joined yet."
  };
  return messages[view?.state] || null;
}

function renderAgenda(container, view, { partnerView = false, previewOfMine = false } = {}) {
  container.innerHTML = "";
  const message = emptyMessage(view, partnerView, previewOfMine);
  if (message && !view.items?.length) {
    container.innerHTML = `<p class="cal-empty">${escapeHtml(message)}</p>`;
    return;
  }
  const data = calendarState.events;
  const from = data?.window.from || currentFrom();
  const days = data?.window.days || calendarState.days;
  const today = localIsoDate();

  for (let i = 0; i < days; i++) {
    const day = addIsoDays(from, i);
    const items = (view.items || []).filter(item => occursOn(item, day));
    const section = document.createElement("section");
    section.className = "cal-day" + (day === today ? " today" : "");
    section.innerHTML = `<h3>${escapeHtml(formatCalDay(day, { weekday: "long", day: "numeric", month: "short" }))}${day === today ? " · Today" : ""}</h3>`;
    if (!items.length) {
      section.insertAdjacentHTML("beforeend", `<p class="cal-free">Nothing scheduled</p>`);
    }
    items.forEach(item => section.appendChild(renderCalItem(item, day)));
    container.appendChild(section);
  }
}

// All-day items use dates (end exclusive); timed items use instants shown in
// this device's time zone.
function occursOn(item, day) {
  if (item.all_day) return item.start <= day && day < item.end;
  const startDay = localIsoDate(new Date(item.start));
  const endDay = localIsoDate(new Date(new Date(item.end).getTime() - 1));
  return startDay <= day && day <= endDay;
}

function renderCalItem(item, day) {
  const element = document.createElement("article");
  const busy = item.kind === "busy";
  element.className = "cal-item" + (busy ? " busy" : "");
  let when = "All day";
  if (!item.all_day) {
    const startDay = localIsoDate(new Date(item.start));
    const endDay = localIsoDate(new Date(new Date(item.end).getTime() - 1));
    const startText = startDay === day ? formatTime(item.start) : "…";
    const endText = endDay === day ? formatTime(item.end) : `${formatTime(item.end)} (${formatCalDay(endDay)})`;
    when = `${startText} – ${endText}`;
  }
  element.innerHTML = busy
    ? `<span class="cal-when">${escapeHtml(when)}</span><strong>Busy</strong>`
    : `<span class="cal-when">${escapeHtml(when)}</span>
       <strong>${escapeHtml(item.title)}</strong>
       ${item.recurring ? `<span class="cal-tag">↻ repeats</span>` : ""}
       ${item.location ? `<span class="home-muted">📍 ${escapeHtml(item.location)}</span>` : ""}
       ${item.calendar_name ? `<span class="home-muted">${escapeHtml(item.calendar_name)}</span>` : ""}`;
  if (item.color && !busy && /^#[0-9a-f]{3,8}$/i.test(item.color)) element.style.borderLeftColor = item.color;
  return element;
}

/* --------------------------- free together --------------------------- */

const TOGETHER_KEY = "baobao.freeTogether";

function togetherPrefs() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(TOGETHER_KEY) || "{}") || {};
  } catch {}
  const from = Number.isInteger(saved.from) && saved.from >= 0 && saved.from <= 23 ? saved.from : 8;
  const to = Number.isInteger(saved.to) && saved.to > from && saved.to <= 24 ? saved.to : 23;
  const min = [30, 60, 120, 180].includes(saved.min) ? saved.min : 60;
  return { from, to, min };
}

function hourLabel(hour) {
  if (hour === 24) return "midnight";
  return new Date(2026, 0, 1, hour).toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit" });
}

function fillTogetherControls() {
  const prefs = togetherPrefs();
  const fromSelect = calEl("calTogetherFrom");
  const toSelect = calEl("calTogetherTo");
  fromSelect.innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${escapeHtml(hourLabel(h))}</option>`).join("");
  toSelect.innerHTML = Array.from({ length: 24 }, (_, i) => i + 1).map(h => `<option value="${h}">${escapeHtml(hourLabel(h))}</option>`).join("");
  fromSelect.value = String(prefs.from);
  toSelect.value = String(prefs.to);
  calEl("calTogetherMin").value = String(prefs.min);
}

function saveTogetherPrefs() {
  let from = Number(calEl("calTogetherFrom").value);
  let to = Number(calEl("calTogetherTo").value);
  if (to <= from) {
    to = Math.min(24, from + 1);
    calEl("calTogetherTo").value = String(to);
  }
  try {
    localStorage.setItem(TOGETHER_KEY, JSON.stringify({ from, to, min: Number(calEl("calTogetherMin").value) }));
  } catch {}
  renderSchedule();
}

function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// Free time both of us have, per day, inside the chosen hours. Busy means:
// my events marked busy (not "free" ones), and every block my partner shares.
// Only times inside the window the server read are considered: on a device
// in another time zone than the couple's, the first and last days are
// partly outside it and must not look free.
function freeTogetherSlots(mineItems, partnerItems, from, days, prefs, nowMs = Date.now(), covered = null) {
  const busy = [...mineItems.filter(i => i.busy !== false), ...partnerItems];
  const result = [];
  for (let i = 0; i < days; i++) {
    const day = addIsoDays(from, i);
    const [y, m, d] = day.split("-").map(Number);
    let start = new Date(y, m - 1, d, prefs.from).getTime();
    let end = new Date(y, m - 1, d, prefs.to).getTime(); // hour 24 rolls over to midnight
    const step = 15 * 60_000;
    if (nowMs > start) start = Math.ceil(nowMs / step) * step;
    if (covered && covered.start > start) start = covered.start;
    if (covered && covered.end < end) end = covered.end;
    const entry = { day, slots: [], allDayBusy: false, past: nowMs >= new Date(y, m - 1, d, prefs.to).getTime(), outside: start >= end };
    result.push(entry);
    if (entry.past || entry.outside) continue;
    if (busy.some(item => item.all_day && item.start <= day && day < item.end)) {
      entry.allDayBusy = true;
      continue;
    }
    const blocks = busy
      .filter(item => !item.all_day)
      .map(item => [Date.parse(item.start), Date.parse(item.end)])
      .filter(([s, e]) => s < end && e > start)
      .sort((a, b) => a[0] - b[0]);
    let cursor = start;
    for (const [s, e] of blocks) {
      if (s > cursor && (s - cursor) / 60_000 >= prefs.min) entry.slots.push({ start: cursor, end: s });
      cursor = Math.max(cursor, e);
      if (cursor >= end) break;
    }
    if (cursor < end && (end - cursor) / 60_000 >= prefs.min) entry.slots.push({ start: cursor, end });
  }
  return result;
}

function togetherBlocker(data) {
  const name = partnerName();
  if (data.mine.state !== "connected") return "Connect your Google Calendar or add your iPhone calendar link (below) first.";
  const partner = data.partner || {};
  const messages = {
    no_partner: "Your partner hasn't joined yet.",
    not_connected: `${name} hasn't connected a calendar yet.`,
    not_sharing: `${name} hasn't shared their calendar with you yet. They can turn on "Share with you" under My calendars & sharing (busy times only is enough).`,
    unavailable: `${name}'s calendar needs reconnecting on their side.`
  };
  return partner.state === "sharing" ? null : (messages[partner.state] || `${name}'s calendar isn't available.`);
}

function renderTogether(container) {
  const data = calendarState.events;
  container.innerHTML = "";
  const blocker = togetherBlocker(data);
  if (blocker) {
    container.innerHTML = `<p class="cal-empty">🫶 ${escapeHtml(blocker)}</p>`;
    return;
  }
  const prefs = togetherPrefs();
  const covered = data.window.start ? { start: Date.parse(data.window.start), end: Date.parse(data.window.end) } : null;
  const days = freeTogetherSlots(data.mine.items, data.partner.items, data.window.from, data.window.days, prefs, Date.now(), covered);
  const all = days.flatMap(day => day.slots.map(slot => ({ ...slot, day: day.day })));
  const total = all.reduce((sum, slot) => sum + (slot.end - slot.start) / 60_000, 0);
  const longest = all.reduce((best, slot) => (!best || slot.end - slot.start > best.end - best.start ? slot : best), null);

  const summary = document.createElement("div");
  summary.className = "cal-together-summary";
  summary.innerHTML = all.length
    ? `<strong>You're both free for ${escapeHtml(formatDuration(total))} this week</strong>
       <span class="home-muted">${all.length} time${all.length === 1 ? "" : "s"} between ${escapeHtml(hourLabel(prefs.from))} and ${escapeHtml(hourLabel(prefs.to))}.
       Longest: ${escapeHtml(formatCalDay(longest.day))}, ${escapeHtml(formatTime(new Date(longest.start).toISOString()))} – ${escapeHtml(formatTime(new Date(longest.end).toISOString()))}.</span>`
    : `<strong>No shared free time this week</strong><span class="home-muted">Try a longer time range, a shorter minimum, or next week (›).</span>`;
  if (!calendarState.status?.share_with_partner) {
    summary.insertAdjacentHTML("beforeend", `<span class="home-muted">Tip: share your calendar too, so ${escapeHtml(partnerName())} sees this as well.</span>`);
  }
  container.appendChild(summary);

  const today = localIsoDate();
  days.forEach(day => {
    const section = document.createElement("section");
    section.className = "cal-day" + (day.day === today ? " today" : "");
    section.innerHTML = `<h3>${escapeHtml(formatCalDay(day.day, { weekday: "long", day: "numeric", month: "short" }))}${day.day === today ? " · Today" : ""}</h3>`;
    if (!day.slots.length) {
      const text = day.past ? "Already over" : day.outside ? "Partly outside this week: see the next week (›)" : day.allDayBusy ? "One of you is busy all day" : "No time free together";
      section.insertAdjacentHTML("beforeend", `<p class="cal-free">${escapeHtml(text)}</p>`);
    }
    day.slots.forEach(slot => {
      const minutes = (slot.end - slot.start) / 60_000;
      const startHour = new Date(slot.start).getHours();
      const whole = minutes >= (prefs.to - prefs.from) * 60;
      const tag = whole ? "☀️ Free all day" : minutes >= 360 ? "🌈 Most of the day"
        : startHour >= 17 ? "🌙 Evening" : startHour < 12 ? "🌅 Morning" : "🌤 Afternoon";
      const item = document.createElement("article");
      const isLongest = longest && slot.start === longest.start;
      item.className = "cal-item together" + (isLongest ? " best" : "");
      item.innerHTML = `<span class="cal-when">${escapeHtml(formatTime(new Date(slot.start).toISOString()))} – ${escapeHtml(formatTime(new Date(slot.end).toISOString()))}</span>
        <strong>${escapeHtml(formatDuration(minutes))} together</strong>
        <span class="cal-tag">${tag}${isLongest ? " · longest this week" : ""}</span>`;
      section.appendChild(item);
    });
    container.appendChild(section);
  });
}

function resetCalendar() {
  Object.assign(calendarState, { status: null, tab: "mine", from: null, events: null });
  ["calAgenda", "calPreviewAgenda", "calCalendarList"].forEach(id => { if (calEl(id)) calEl(id).innerHTML = ""; });
  if (calEl("calSettingsCard")) calEl("calSettingsCard").hidden = true;
  if (calEl("calPreview")) calEl("calPreview").hidden = true;
}
