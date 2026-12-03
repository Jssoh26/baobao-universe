# Xiaobaobao — Version 2.1.0
A gentle pixel bear, ruler of the Baobao Universe. Independent project, not an official OpenAI or Google product.

## Install or update
Do not open popup.html directly; it is an extension control panel, not a standalone app.
1. Extract the ZIP into a permanent folder.
2. Open chrome://extensions in Chrome and turn on Developer mode.
3. Choose Load unpacked and select the extracted folder containing manifest.json.
4. When updating: replace files in your EXISTING extension folder, click Reload in chrome://extensions, then REFRESH your open webpages. Keep the same folder to preserve the extension ID and local profile.
5. Pin/open Xiaobaobao from Chrome's Extensions puzzle icon and choose Show on this page.
6. To have him return automatically, approve Always on this site or Always on supported websites. Existing approved tabs are invited immediately. The extension also restores approved visits at startup, tab activation and completed page loads.

Chrome's internal/protected pages, Web Store, tab strip, address bar, other apps and unsupported embedded surfaces cannot host this pet. Discarded/sleeping tabs may need loading/refresh. Hide on this page and global Disable remain under your control; automatic recovery respects those choices. A site may remove/cover DOM overlays; recovery is bounded rather than an endless fight with the page.

## Original art, more life
See STYLE-GUIDE.md. The original pixel sheet is retained. His little straight mouth is not redrawn. Expressions and whole-body movement add life: short strolls, a wave, reading, happy bounces, carried wiggles, paw pokes, a sleepy tilt and a stretch. Visual pokes do not press real buttons or change page content. Reading is pretend unless you explicitly submit text to the optional AI helper.

## Routine, mood and friendship
- A shared local profile tracks happiness, energy and friendship. Content: little strolls/reading. Delighted: warmer happy gestures/play. Sleepy: slower motion and sitting. Sleeping: a short nap. Curious: looking around and reading. These are game states, not inferences about your emotions.
- Meals happen about once an hour while a visible companion tab is in use. Quiet mode, editing, focus sessions and active interactions defer automatic events. No queue of missed meals or notifications while Chrome is closed.
- Manual food picker includes burger and onigiri favourites, buns, banana, apple, berries and vegetables. Favourite foods earn a warmer reaction and slightly more friendship. Care gains are rate-limited to once a minute. The helper's courtesy is never gated by friendship.
- Friendship/energy are not reduced because you spend time away. There is no punishment, guilt or demand for attention. Export/import the companion profile from Settings to preserve his state across reinstalls. Permissions and AI credentials are excluded.
- After around 35–55 minutes of counted visible awake time, or when energy is low, he can take a 5–15 minute nap. Duration depends on energy. Naps use wall time, so a nap can finish while you're away. Normal scrolling/mouse movement does not wake him. Tap/carry him or choose Wake gently to interrupt: a brief sleepy wobble/eye expression, then back to helping.
- Visual snoring cycles Z → ZZ → ZZZ on a small internal timer. No sound.

## Toys, wardrobe and focus
- Drag/carry the bear. Release to land. Shared normalized screen position is restored across approved tabs and clamped for different viewport sizes. An object perch itself cannot be shared with an unrelated page.
- Toss the ball by dragging/releasing, or use arrow keys while the ball is focused. Chase attention starts at 140px and grows 45px each active play minute, up to 85% of the viewport (minimum cap 140px). He chases/kicks when awake, sufficiently energetic and in range. Out-of-range play does not force him to cross the screen.
- Ball lifetime: 2 minutes, 3 minutes (default), or until removed/page reload. Expiry counts visible unpaused time on that page; a permanent ball is not a cross-page saved object.
- Wardrobe: none, crown, bow, star, halo, headphones or scarf. Seasonal accent is a separate toggle. Offline auto themes use Singapore fixed-date seasons; Lunar New Year is manually selectable. His crown rests during a nap.
- Optional 25-minute focus timer counts visible unpaused time in that tab; start/pause/reset controls. No audio, OS notification or forced break.
- Optional tiny on-page stats; full happiness, energy, friendship and mood explanations are in the popup.

## Gentle controls
Short local strolls, shared reaction cooldown (40s by default; 20/60 options), 650ms hover dwell, suppressed gestures in text fields, quiet mode, reduced-motion support, pause, hide and size controls. Speech stays close to him, scales with his size and enters with a small translation; the text remains visible if animations are paused. Long AI replies are shortened on-page and fully available in the popup. Escape hides him only while his controls are focused.

## Optional Baobao Universe sync (2.1.0)
1. Sign in to Baobao Universe, open **Pet**, and choose **Link Chrome extension**. A code appears that works once, for 10 minutes.
2. In Chrome, open Xiaobaobao → **Sync**, enter the code and choose **Link this browser**.
3. Choose once:
   - If your account has no Xiaobaobao yet: **Import this browser's Xiaobaobao** or **Start fresh**.
   - If it already has one: **Keep the website's** or **Use this browser's**. The other is set aside (archived on the server, or kept as a local backup), never merged.
4. From then on, feeding, cuddles, play, naps and the wardrobe match on both sides. Chrome applies care instantly and confirms it with the server. The popup refreshes when it opens, and pages within about 20 seconds.
5. Offline care is queued and sent once when you're back. To stop syncing, use **Unlink** (here or on the website); he stays here as he is.

## Optional local AI
Read local-ai/README.md. Install Node.js 20+ and Ollama yourself, download/warm gemma3:1b, launch the supplied loopback backend with your extension ID and pair using its temporary code. AI is not preinstalled or automatically running. It uses no cloud key.
Capture selected text or a common webpage search query into the popup, review it, then press Explain simply. Chrome's address bar is inaccessible. Only submitted text reaches your local model. No automatic page reading or browser-control tools. Answers can be wrong; actual speed depends on your PC.

## Performance and storage
Shared lossless image asset rather than a large embedded base64 sheet in every tab. Hidden tabs delay creation of their visual pet. Sprite/behavior work is O(1) per update: about 6 idle updates/sec, about 2 while sleeping, active motion limited to roughly 30; paused/hidden/disabled animation stops. Pointer checks are throttled to 4/sec; drag rendering is frame-limited. Explicit perch search visits at most 600 nodes and measures at most 120 rectangles. Direct-root recovery observes no page subtree and is capped at three attempts per minute. Life state is checked about once per active minute, not on each animation frame.

Local storage contains preferences, shared position, selected site patterns, current profile and routine timestamps. No activity histories, mouse tracks, typed keys or browsing history are recorded. Pairing code is Chrome-session-only. Actual CPU/RAM has not been benchmarked on your PC. See SECURITY.md and PRIVACY.md.

## Versioning
2.0.2 incorporates the post-2.0.0 fixes/features requested together; 2.0.1 was not separately published. Future fixes use increasing versions. Unpacked extensions update manually under the same folder. A future approved Web Store item could use Chrome-managed updates under the same store ID. There is no custom updater or hidden startup service.

Maintainers: the included tools/release.py validates and builds future ZIPs. Keep manifest/settings/popup version labels aligned, run the included tests, then package with an increasing version. Read AGENTS.md and STYLE-GUIDE.md first.
