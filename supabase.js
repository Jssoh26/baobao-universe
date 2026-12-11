const SUPABASE_URL = "https://xobbrvxbbbdokvgfvsga.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_BlrpkMwbZHplsSVI0BroUw_teaFwUeF";

// Public bot username (without @), used for "Open Telegram" links.
// Leave empty until the bot exists; the page then shows the code to send.
const TELEGRAM_BOT_USERNAME = "BaobaoUniverseBot";

// The separate food/nutrition bot (without @). Leave empty until it exists;
// the Health page then shows the code to send instead of a button.
const FOOD_BOT_USERNAME = "";

// Rehearsal only: when this page is served from localhost, it can talk to a
// local Supabase stack (`supabase start`) instead of production:
//   http://localhost:8000/?backend=local&key=<publishable/anon key from `supabase status`>
// Optional: &url=http://127.0.0.1:54321 (the default). Remembered for this
// browser tab; `?backend=production` switches back. Ignored on any other host,
// so the live site always uses production.
const BAOBAO_BACKEND = (() => {
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (!isLocalHost) return null;
  try {
    const params = new URLSearchParams(location.search);
    if (params.get("backend") === "production") sessionStorage.removeItem("baobao.backend");
    if (params.get("backend") === "local" && params.get("key")) {
      const url = params.get("url") || "http://127.0.0.1:54321";
      if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) {
        sessionStorage.setItem("baobao.backend", JSON.stringify({ url, key: params.get("key") }));
      }
    }
    return JSON.parse(sessionStorage.getItem("baobao.backend") || "null");
  } catch {
    return null;
  }
})();

const db = window.supabase.createClient(
  BAOBAO_BACKEND ? BAOBAO_BACKEND.url : SUPABASE_URL,
  BAOBAO_BACKEND ? BAOBAO_BACKEND.key : SUPABASE_ANON_KEY
);

// Links the app builds (invite links, sign-up email redirects) carry the
// local backend along, so a partner opening an invite in another browser or
// a private window also lands on the local stack, never on production.
function backendQuery() {
  if (!BAOBAO_BACKEND) return "";
  const params = new URLSearchParams({ backend: "local", key: BAOBAO_BACKEND.key, url: BAOBAO_BACKEND.url });
  return `?${params}`;
}

// On localhost, always show which backend the page talks to.
if (BAOBAO_BACKEND || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
  document.addEventListener("DOMContentLoaded", () => {
    const badge = document.createElement("div");
    badge.textContent = BAOBAO_BACKEND ? `Local backend · ${BAOBAO_BACKEND.url}` : "Production backend";
    badge.setAttribute("role", "status");
    badge.style.cssText = "position:fixed;top:8px;right:8px;z-index:9999;pointer-events:none;padding:6px 12px;border-radius:999px;font:700 12px system-ui;" +
      (BAOBAO_BACKEND ? "background:#f59e0b;color:#111;" : "background:#dc2626;color:#fff;");
    document.body.appendChild(badge);
  });
}
