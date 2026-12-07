/* ---------------------------------------------------------------------------
   Installable app (PWA): registers the service worker and offers "Install"
   where the browser allows it (Chrome/Edge on Android and desktop). On
   iPhone, Safari's Share → Add to Home Screen does the same.
--------------------------------------------------------------------------- */

let deferredInstallPrompt = null;

function isInstalledApp() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  const button = document.getElementById("installButton");
  if (button) button.hidden = false;
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  const button = document.getElementById("installButton");
  if (button) button.hidden = true;
  const state = document.getElementById("installState");
  if (state) state.textContent = "Installed! Open Baobao from your home screen.";
});

async function installApp() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice.catch(() => null);
  deferredInstallPrompt = null;
  document.getElementById("installButton").hidden = true;
}

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(error => console.warn("Service worker not registered:", error?.message));
  });
}

if (isInstalledApp()) document.documentElement.classList.add("installed-app");
