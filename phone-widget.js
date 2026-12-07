/* ---------------------------------------------------------------------------
   Home-screen widget (Our Space). Each person can make one private widget
   link; the `widget` Edge Function turns it into a summary for Scriptable
   (iPhone) or KWGT (Android). The link is shown once, right after it's made,
   and can be replaced or turned off here.
--------------------------------------------------------------------------- */

const widgetState = { status: null, link: "", script: "" };

function widgetEl(id) {
  return document.getElementById(id);
}

function widgetLinkFor(token) {
  const base = BAOBAO_BACKEND ? BAOBAO_BACKEND.url : SUPABASE_URL;
  const key = BAOBAO_BACKEND ? BAOBAO_BACKEND.key : SUPABASE_ANON_KEY;
  // The publishable key is public (it's in this page too); it only lets the
  // request through Supabase's gateway. The token is what grants access.
  return `${base}/functions/v1/widget?t=${encodeURIComponent(token)}&apikey=${encodeURIComponent(key)}`;
}

function widgetWhen(iso) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function renderWidgetCard() {
  const status = widgetState.status;
  const active = Boolean(status?.active);
  const state = widgetEl("widgetState");
  if (!state) return;
  if (!status) {
    state.textContent = "";
  } else if (active) {
    const used = status.last_used_at ? `last updated a widget ${widgetWhen(status.last_used_at)}` : "not used by a widget yet";
    state.textContent = `✅ Widget link on · made ${widgetWhen(status.created_at)} · ${used}`;
  } else {
    state.textContent = "No widget link yet.";
  }
  state.classList.toggle("on", active);
  widgetEl("widgetMakeButton").textContent = active ? "🔄 Make a new link (for a new phone)" : "✨ Make my widget link";
  // Once there is a link, making another is the secondary action.
  widgetEl("widgetMakeButton").classList.toggle("upload-btn", !active);
  widgetEl("widgetOffButton").hidden = !active;
  widgetEl("widgetReady").hidden = !widgetState.link;
  widgetEl("widgetLinkInput").value = widgetState.link;
}

async function loadWidgetStatus() {
  if (!window.baobao?.coupleId) return;
  const { data, error } = await db.rpc("my_widget_token_status");
  widgetState.status = error ? null : data;
  renderWidgetCard();
}

function widgetCopyStatus(message, isError = false) {
  const element = widgetEl("widgetCopyStatus");
  element.textContent = message;
  element.classList.toggle("error", isError);
}

async function makeWidgetLink() {
  if (widgetState.status?.active &&
      !confirm("Make a new widget link? Widgets using your current link stop updating until you set them up again with the new one.")) {
    return;
  }
  const button = widgetEl("widgetMakeButton");
  button.disabled = true;
  try {
    const { data, error } = await db.rpc("create_my_widget_token");
    if (error) throw error;
    widgetState.link = widgetLinkFor(data.token);
    // Fetch the iPhone script now, so "Copy" can write to the clipboard
    // straight from the tap (iOS only allows that inside the tap itself).
    try {
      const response = await fetch("widget/baobao-widget-ios.js", { cache: "no-cache" });
      widgetState.script = response.ok ? await response.text() : "";
    } catch {
      widgetState.script = "";
    }
    widgetCopyStatus("");
    await loadWidgetStatus();
  } catch (error) {
    alert(error.message || "Couldn't make the widget link.");
  } finally {
    button.disabled = false;
  }
}

function widgetFormulas() {
  const link = widgetState.link;
  return ["days", "exercise", "pet", "plans", "together"]
    .map(key => `$wg("${link}", json, ".lines.${key}")$`)
    .join("\n");
}

async function copyWidgetText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Older browsers: copy through a temporary text box.
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.appendChild(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    if (!ok) {
      widgetCopyStatus("Couldn't copy here. Open \"Show the link itself\" and copy it by hand.", true);
      return;
    }
  }
  widgetCopyStatus(done);
}

function copyWidgetScript() {
  if (!widgetState.link) return;
  if (!widgetState.script.includes("__BAOBAO_WIDGET_LINK__")) {
    widgetCopyStatus("Couldn't load the iPhone script. Check your connection and make the link again.", true);
    return;
  }
  copyWidgetText(
    widgetState.script.replace("__BAOBAO_WIDGET_LINK__", widgetState.link),
    "📱 Copied! Open Scriptable, tap +, paste, and name it Baobao Universe."
  );
}

function copyWidgetFormulas() {
  if (!widgetState.link) return;
  copyWidgetText(widgetFormulas(), "🤖 Copied 5 lines! Paste one line into each KWGT Text item.");
}

function copyWidgetLink() {
  if (!widgetState.link) return;
  copyWidgetText(widgetState.link, "📋 Link copied.");
}

async function turnOffWidget() {
  if (!confirm("Turn off your widget link? Your widget will stop updating.")) return;
  const { error } = await db.rpc("revoke_my_widget_token");
  if (error) {
    alert(error.message);
    return;
  }
  widgetState.link = "";
  widgetState.script = "";
  widgetCopyStatus("");
  await loadWidgetStatus();
}

// Signing out or switching space forgets the link shown on this page.
function resetWidgetCard() {
  Object.assign(widgetState, { status: null, link: "", script: "" });
  renderWidgetCard();
}
