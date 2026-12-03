const SUPABASE_URL = "https://xobbrvxbbbdokvgfvsga.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_BlrpkMwbZHplsSVI0BroUw_teaFwUeF";

// Public bot username (without @), used for "Open Telegram" links.
// Leave empty until the bot exists; the page then shows the code to send.
const TELEGRAM_BOT_USERNAME = "";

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

if (BAOBAO_BACKEND) {
  document.addEventListener("DOMContentLoaded", () => {
    const badge = document.createElement("div");
    badge.textContent = `Local backend · ${BAOBAO_BACKEND.url}`;
    badge.setAttribute("role", "status");
    badge.style.cssText = "position:fixed;top:8px;right:8px;z-index:9999;padding:6px 12px;border-radius:999px;background:#f59e0b;color:#111;font:700 12px system-ui;";
    document.body.appendChild(badge);
  });
}
