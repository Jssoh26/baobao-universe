// Baobao Universe service worker: makes the site installable and lets the
// app shell open without a connection. Pages, scripts and styles are always
// fetched fresh first (so updates show at once); the cached copy is only a
// fallback when offline. Nothing from Supabase or other sites is touched,
// and nothing private is cached: only this site's own files.
const CACHE = "baobao-shell-v8";
const SHELL = [
  "./", "index.html", "style.css", "supabase.js", "script.js", "exercise.js", "exercise-charts.js", "ui.js", "health.js", "health-charts.js", "fitness-art.js", "fitness.js", "pet.js", "music.js", "calendar.js", "tabs.js", "phone-widget.js", "app.js", "pwa.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Only the app shell (pages, code, styles, icons); photos and songs are left alone.
  const shell = request.mode === "navigate" || /\.(?:html|js|css|webmanifest|png)$/.test(url.pathname) && !url.pathname.includes("/images/");
  if (!shell) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request.mode === "navigate" ? "./" : request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request.mode === "navigate" ? "./" : request).then((hit) => hit || Response.error())),
  );
});
