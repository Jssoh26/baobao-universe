/* ---------------------------------------------------------------------------
   Read-only Google Calendar. The google-calendar Edge Function holds the
   Google tokens and decides what a partner may see on every request; this
   page only renders what it is given. Times are shown in this device's time
   zone; all-day events keep their calendar dates.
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
    exchange: "Google didn't confirm the connection. Please try again."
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

function renderCalendarStatus() {
  const status = calendarState.status;
  const name = partnerName();
  calEl("calTabPartner").textContent = `${name}'s schedule`;
  calEl("calShareLabel").textContent = `Share with ${name}`;
  calEl("calPreviewButton").textContent = `👀 Preview what ${name} sees`;
  calEl("calPreviewTitle").textContent = `What ${name} sees`;

  const needsReconnect = status?.connected && status.status !== "active";
  calEl("calConnectCard").hidden = Boolean(status?.connected && !needsReconnect);
  calEl("calConnectTitle").textContent = needsReconnect ? "Reconnect Google Calendar" : "Connect your Google Calendar";
  calEl("calConnectButton").textContent = needsReconnect ? "🔄 Reconnect" : "📅 Connect Google Calendar";
  if (needsReconnect) {
    calEl("calConnectText").textContent =
      "Google no longer accepts Baobao Universe's access (it may have been removed in your Google account). Nothing is shown or shared until you reconnect; your settings are kept.";
  }

  calEl("calSettingsCard").hidden = !status?.connected;
  if (!status?.connected) return;
  calEl("calAccount").textContent = status.google_account ? `Connected as ${status.google_account}` : "Connected";
  calEl("calShareToggle").checked = status.share_with_partner;

  const list = calEl("calCalendarList");
  list.innerHTML = "";
  status.calendars.forEach(cal => {
    const row = document.createElement("div");
    row.className = "cal-calendar-row";
    row.dataset.calendarId = cal.calendar_id;
    const id = `cal-show-${btoa(unescape(encodeURIComponent(cal.calendar_id))).replace(/[^A-Za-z0-9]/g, "")}`;
    row.innerHTML = `
      <label class="checkbox-row" for="${id}">
        <input type="checkbox" id="${id}" data-field="selected" ${cal.selected ? "checked" : ""}>
        <span class="cal-dot" style="background:${escapeHtmlAttribute(cal.color || "#a78bfa")}"></span>
        <span>${escapeHtml(cal.summary || cal.calendar_id)}${cal.is_primary ? " <span class=\"home-muted\">(main)</span>" : ""}</span>
      </label>
      <label class="cal-share-select">
        <span class="visually-hidden">What ${escapeHtml(partnerName())} sees from ${escapeHtml(cal.summary || "this calendar")}</span>
        <select data-field="share_mode">
          <option value="none" ${cal.share_mode === "none" ? "selected" : ""}>${escapeHtml(partnerName())} sees nothing</option>
          <option value="busy" ${cal.share_mode === "busy" ? "selected" : ""}>Busy times only</option>
          <option value="details" ${cal.share_mode === "details" ? "selected" : ""}>Event details</option>
        </select>
      </label>
    `;
    list.appendChild(row);
  });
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
  const calendars = [...document.querySelectorAll(".cal-calendar-row")].map(row => ({
    calendar_id: row.dataset.calendarId,
    selected: row.querySelector('[data-field="selected"]').checked,
    share_mode: row.querySelector('[data-field="share_mode"]').value
  }));
  try {
    calendarState.status = await calInvoke({ op: "update", share_with_partner: calEl("calShareToggle").checked, calendars });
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
    calendarState.status = { connected: false, partner_name: calendarState.status?.partner_name };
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
    ? `Read-only, from Google Calendar · times in ${deviceTz}`
    : `Read-only, from Google Calendar · times in ${deviceTz} (this device); days follow ${coupleTz}`;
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
  const view = calendarState.tab === "mine" ? data.mine : data.partner;
  renderAgenda(calEl("calAgenda"), view, { partnerView: calendarState.tab === "partner" });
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
    not_connected: partnerView ? (previewOfMine ? "Nothing: you're not connected." : `${name} hasn't connected Google Calendar.`) : "Connect Google Calendar to see your schedule here.",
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

function resetCalendar() {
  Object.assign(calendarState, { status: null, tab: "mine", from: null, events: null });
  ["calAgenda", "calPreviewAgenda", "calCalendarList"].forEach(id => { if (calEl(id)) calEl(id).innerHTML = ""; });
  if (calEl("calSettingsCard")) calEl("calSettingsCard").hidden = true;
  if (calEl("calPreview")) calEl("calPreview").hidden = true;
}
