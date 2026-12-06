# Version 2.1.0 — verification and performance

## Optional sync (2.1.0)
- **Network:** the one network endpoint added is the configured Baobao Universe pet-sync URL. It's listed in the extension CSP and in tools/release.py, and is used only by the background service worker after the user links.
- **Linking:** the pairing code is single-use and expires in 10 minutes. The device token (256-bit random) is stored only as a SHA-256 hash on the server and can be revoked from either side. A revoked token makes the extension forget the link and keep working locally.
- **Who can control sync:** only extension pages can link, choose or unlink. Content scripts on websites can't.
- **Correctness:** care actions carry random ids and are applied once by the server, with optimistic version checks. The local queue survives restarts and offline time.
- **Data sent:** only the pet profile, accessory and actions.


## Boundaries
Manifest V3; required permissions remain activeTab, scripting and storage. Website/local-AI access is optional. No remote JavaScript, eval, telemetry, cloud AI, cookie/history API, native messaging, OS startup registration or page-message bridge. Browser tab activation/completed-load events restore only already-approved visits; URLs are checked transiently, never retained or used for analytics. No tab titles are collected.

Only the original sprite sheet is used, stored as a lossless WebP extension resource. The resource can be loaded by matching web origins; it contains no secrets. Dynamic resource URLs are requested in the manifest. No redrawn/generated replacement bear poses are shipped.

## Work bounds
O(1) sprite, physics and state work per update. Idle ~6 updates/sec, sleeping ~2/sec, active motion roughly <=30/sec, with no animation scheduler in hidden, paused or disabled tabs. Drag pointer events record the latest coordinates; painting is frame-limited. Pointer proximity checks <=4/sec, with no event history. Explicit perch search O(min(N,600)) nodes, <=120 rectangle reads; following a perch measures one rectangle. Holiday choice is cached for one minute, speech height until text/size/viewport changes. Shared position is saved on tab leave/drag release, not each frame.

Bulk tab injection is O(T) once when requested/startup, with <=4 simultaneous injections. Activation/load checks operate on the selected tab and approved pattern list, without a polling loop. Persistent state transitions are serialized to prevent duplicate concurrent meals; shared wall-time limits double-counted visible time across windows. Life state is requested at most once per active minute plus explicit interactions/visibility refreshes. Automatic food/nap activity uses no browser alarm or background service. Recovery watches direct root children only, not the page subtree, and is capped at three restores per minute.

These are code-level bounds, not measured CPU/RAM guarantees. Chrome, page layout, decoded image caching, refresh rate and your device affect actual resource use. Paused/hidden animation also freezes decorative CSS motion. Local AI uses extra resources only when explicitly requested and can hold a model in memory through Ollama's configured keep-alive; stop the backend/Ollama when not wanted.

## Optional backend
The manual Node backend binds only 127.0.0.1:43187, checks Host and extension Origin when present, a constant-time random bearer token, JSON type, 8KB request/2,000-character input limits and one simultaneous request. The configured upstream is 127.0.0.1:11434 with a 25-second timeout, no arbitrary URL or cloud model. Tokens are held in trusted Chrome session storage, not exposed to content scripts/exported profiles. Model output is textContent, not HTML. No queries or answers are logged by the supplied backend.

## Validation
Automated tests cover favourite-food care limits, retained friendship when away, 5–15 minute nap bounds/completion/interruption, meal suppression and timing, cross-window counting, expanding/capped ball attention, bounce and position bounds, mood choices, hover cooldown/focus pause, optional-site migration, startup/activation restoration, disabled/restricted cases, bounded injections, revocation and validated profile import. Image checks compare the lossless runtime atlas with the supplied original's visible pixels. Packaging validates syntax, permission allowlist, permitted network entry point, version alignment and exact asset inclusion.

Browser QA uses the actual companion and popup scripts with a mock Chrome service, including visible snack/speech, original-mouth animation, naps/wake, wardrobe and underlying-page controls. Backend tests mock the model; actual Ollama speed/quality requires your local setup. Not independently audited, not tested as a signed Web Store installation, and not guaranteed on every website. A closed Shadow DOM is style isolation, not a security boundary against the host page. If updating from an older version, refresh pages after extension reload to discard old script contexts.
