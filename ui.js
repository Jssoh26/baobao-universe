/* ---------------------------------------------------------------------------
   Shared UI helpers for the newer pages (Health, Baobao Fit): toasts, number
   formatting, request ids and small states (loading, empty, error).
--------------------------------------------------------------------------- */

function uiToastHost() {
  let host = document.getElementById("toastHost");
  if (!host) {
    host = document.createElement("div");
    host.id = "toastHost";
    host.className = "toast-host";
    host.setAttribute("role", "status");
    host.setAttribute("aria-live", "polite");
    document.body.appendChild(host);
  }
  return host;
}

// kind: "info" | "good" | "error"
function showToast(message, kind = "info", ms = 3200) {
  if (!message) return;
  const toast = document.createElement("div");
  toast.className = `toast toast-${kind}`;
  toast.textContent = message;
  uiToastHost().appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 300);
  }, kind === "error" ? Math.max(ms, 5000) : ms);
}

function uiNum(value, digits = 0) {
  if (value === null || value === undefined || value === "" || Number.isNaN(Number(value))) return "—";
  return Number(value).toLocaleString("en-SG", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function uiRequestId() {
  return (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function uiEscape(text) {
  return String(text ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function uiState(container, kind, message) {
  if (!container) return;
  const icon = { loading: "⏳", empty: "🌱", error: "⚠️" }[kind] || "";
  container.innerHTML = `<p class="ui-state ui-state-${kind}" ${kind === "error" ? 'role="alert"' : ""}>${icon} ${uiEscape(message)}</p>`;
}

// "2026-12-10" → "Thu 10 Dec"
function uiDayLabel(isoDate, opts = { weekday: "short", day: "numeric", month: "short" }) {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-SG", opts);
}

function uiAddDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Friendly text for a Supabase/Postgres error.
function uiError(error) {
  if (!error) return "";
  const text = error.message || String(error);
  if (/Failed to fetch|NetworkError|network/i.test(text)) return "Couldn't reach the server. Check your connection and try again.";
  if (/permission denied/i.test(text)) return "You don't have access to that.";
  return text;
}
