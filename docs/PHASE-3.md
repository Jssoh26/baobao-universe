# Phase 3: Xiaobaobao on the website, synced with the Chrome extension

Nothing in this phase touched live Supabase or the existing pages. Everything was tested against the local Postgres and a local stand-in for the `pet-sync` Edge Function.

## The flow that works

1. Sign in, then open **🐻 Pet**. If you have no cloud Xiaobaobao yet, you can adopt one or link the extension.
2. Choose **Link Chrome extension**. A code appears that works once, for 10 minutes. In Chrome, open Xiaobaobao → **Sync**, enter the code, then **Link this browser**.
3. Choose once:
   - **No cloud pet yet:** **Import this browser's Xiaobaobao** (a one-time import; his snacks count toward keepsakes) or **Start fresh**.
   - **A cloud pet exists:** **Keep the website's** or **Use this browser's**. The one you don't pick is archived on the server, or kept as a local backup in Chrome. Nothing is merged silently.
4. **Feed on the website:** the popup shows it as soon as it opens, and open pages within about 20 seconds.
5. **Feed in Chrome:** it's applied instantly there and confirmed by the server. The Pet page picks it up on refresh, and every 15 seconds while open.
6. **Your partner:** has their own pet. You each see the other's pet read-only, with no controls. The other couple sees neither.
7. **Unlink:** from the Pet page (Linked browsers → Unlink) or from the extension. Xiaobaobao stays in Chrome as he is and stops syncing.

## How it's built

| Piece | What it does |
| --- | --- |
| `extension/life.js` | The care rulebook, unchanged except for a new gentle **play** action, which shares the 1-minute care cooldown and costs a little energy. |
| `supabase/functions/_shared/xiaobaobao-life.mjs` | Generated from `extension/life.js` (`npm run build:life`). `npm run check` fails if the two drift, so the server and Chrome apply identical rules. |
| `supabase/functions/_shared/pet-rules.mjs` | Cloud-only additions: care counters, **growth stages** by friendship (Tiny cub → Little explorer → Galaxy buddy → Universe guardian; the whole bear grows slightly on the web), **11 keepsakes** for care milestones, and the wardrobe. Counters and unlocks only ever go up, and time away costs nothing. |
| `supabase/functions/pet-sync/` + `_shared/pet-sync.mjs` | Edge Function. Website users are identified by their Supabase JWT; extensions by a device token. Operations: pair, state, adopt, import (the one-time choice), action (1–50 at a time), unlink. |
| `supabase/migrations/20261205090000_xiaobaobao_pets.sql` | **Tables:** `pets` (state + version), `pet_actions` (one row per action id), `pet_devices` (token hash, revocation), `pet_pair_codes` (hashed, 10-minute, single-use), `pet_archives`. **Website RPCs:** pairing code, list or revoke devices. Everything else is service-role only. Partners can read each other's pet; nobody writes directly. |
| `extension/sync.js` + `background.js` + `popup.*` (v2.1.0) | Sync tab, offline queue, applying the server's state, popup-only control. |
| `pet.js`, `index.html`, `style.css` | Pet page. It uses the original atlas (`assets/xiaobaobao-main.webp`, byte-identical, sha256 `d43003f9…f093`) with its original frame rows and pixelated scaling. It has mood, meters and nap status; Feed with the 8 foods (favourites marked), Cuddle, Play, Nap, Wake gently; the wardrobe; growth and keepsakes; the partner's pet; linked browsers. Animation runs only while the page is visible and respects reduced motion. |

### Why nothing counts twice or gets overwritten

- Every care action has a random `action_id` (website clicks, extension actions, retries).
- **Applied once:** the server computes the new state from the latest saved version, then calls `pet_commit`. That records the action id and saves only if the pet's version hasn't changed. If someone else changed it first, the server recomputes on top of the newer state and tries again. A repeated action id returns the original result.
- **Chrome:** care goes through the existing serial life queue, is applied locally, and is added to a queue in `chrome.storage.local` that survives restarts and offline time. When the server answers, its state replaces the local one, and anything still unconfirmed is replayed on top, so nothing flickers away.
- **Order:** actions are applied in the order the server receives them, at the server's time. Offline care is never back-dated, so older actions can't roll back newer progress such as meal times or naps.

### What leaves the browser

Only the pet's game profile, his accessory, and care actions. Tests confirm that site permissions, page position, quiet mode and other preferences, and the local AI pairing never appear in any request. An unlinked extension makes no network requests at all.

**Not synced:** the extension's per-page visual play (ball physics, perches, focus timer) stays on that page. Dance and Ball in the popup count as **play** care when linked.

## Tests

| Command | What it checks |
| --- | --- |
| `npm run test:extension` | The extension's existing `life.cjs`, `background.cjs` and local-AI tests (unchanged and passing), plus the new `sync.cjs`. It checks: no traffic until linked, popup-only control (a website tab is refused, the popup opened in a tab is accepted), the one-time import, a pet-only payload, the offline queue sent once, wardrobe sync, backup restore blocked while linked, and revocation falling back to local. |
| `npm run test:pets` (10 tests) | The **real extension background** running in a sandbox against the real handler and database. It checks: pairing with bad and reused codes, import, keep-cloud vs use-extension (with archive), feeding both ways, the partner's separate pet, direct writes refused, the second couple isolated, offline care with a lost reply then retry counting once, restart with a queue, 7 simultaneous actions from two browsers and the website (including a website click retried 3 times) giving exactly +5, wardrobe across devices, revocation from the website and the partner not being able to revoke, care rules, growth and unlocks, and no loss after 30 days away. |
| `npm run test:pet-web` | **The real extension loaded unpacked in Chromium**, with the website in the same browser. It runs the whole flow above, including offline in Chrome, then revocation, a phone-sized Pet page, and a second couple. |
| `npm run test:db`, `test:telegram`, `test:web`, `test:exercise-web`, `test:stats-web` | Earlier phases, all still passing |
| `extension/tools/release.py` | Validates v2.1.0: syntax, permissions unchanged, network allowlist (local AI + the pet-sync host only), aligned versions, the original atlas lock, deterministic zip |

## What still needs a staging check

- Deploying `pet-sync` with `--no-verify-jwt`, and real Supabase JWT checks through `auth.getUser`.
- CORS from the GitHub Pages origin and from `chrome-extension://…` to `*.supabase.co/functions/v1/pet-sync`. Locally the extension reached a test server on the CSP-allowed loopback port instead.
- `supabase-js` `functions.invoke` error shapes (HTTP errors vs network errors) against the real gateway.
- Chrome killing the service worker mid-sync: covered locally by the restart test, but not on a real long-running profile.
- The extension's `connect-src` for a staging project URL if you test against staging. Change `extension/settings.js` and `manifest.json` together, and `release.py` checks them.

## Install or update the extension (Load unpacked)

1. Use the `extension/` folder from this branch, or a zip built with `python3 extension/tools/release.py extension --out releases`.
2. **Back up first:** open Xiaobaobao → Settings → **Export companion profile**.
3. **Updating from 2.0.2:** copy the new files **over your existing extension folder**, so the extension ID and local pet are kept. Then go to `chrome://extensions` → Xiaobaobao → **Reload**, and refresh open pages.
4. **New install:** go to `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the folder containing `manifest.json`.
5. The version shown in the popup should be **2.1.0**, with a new **Sync** tab.
6. **Show on this page** only works on normal websites. Chrome doesn't let extensions appear on the New Tab page, `chrome://` pages, the Chrome Web Store or PDF viewers.

## Manual test (5 minutes, two people)

1. **You:** website → **Pet** → **Link Chrome extension**. In Chrome → Xiaobaobao → **Sync** → enter the code → **Link this browser** → **Import this browser's Xiaobaobao**. Back on the website press **↻ Refresh**: he's there with your snacks and accessory.
2. **Website:** **Feed** a burger. Close and reopen the extension popup: the stats include the snack.
3. **Chrome:** open any website, **Show on this page**, then feed him from the popup. Website → **↻ Refresh**: the snack count went up by one.
4. **Offline:** turn off Wi-Fi, feed him in Chrome (the Sync tab says one change is waiting), turn Wi-Fi back on, then **Sync now**. The website goes up by exactly one.
5. **Wardrobe:** pick **Headphones** in the extension's Wardrobe. The website shows them after refresh.
6. **Partner:** they open **Pet** and **Adopt**. They see your bear read-only, with no buttons, and feeding theirs doesn't change yours.
7. **Unlink:** website → Linked browsers → **Unlink**. Feed in Chrome; after reopening, the popup's Sync tab says "Not linked" and the bear is still there.
