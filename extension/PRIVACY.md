# Xiaobaobao privacy policy
Effective: 5 December 2026. Version 2.1.0.

Xiaobaobao is a local browser companion. No analytics, advertising, remote scripts, cloud AI, cookie reading or browsing-history collection is included.

Optional Baobao Universe sync (off by default). Only if you link this browser with a code from your Baobao Universe Pet page, the extension sends to that service's pet-sync endpoint (your Supabase project):
- his game profile (happiness, energy, friendship, snacks, nap and meal times)
- his chosen accessory
- your care actions, each with a random id

It receives the saved pet back. The link is a random device token stored in this browser's extension storage. It is never included in profile exports, and you can revoke it here (Unlink) or on the website. Nothing is sent before linking or after unlinking. Site permissions, the pet's page position, your settings, the local AI pairing code, page content, URLs and browsing history are never sent. Unlinking keeps the pet on this computer as he is. A copy of the browser's own pet from before linking is kept locally.

Local storage holds preferences, selected automatic website patterns, a normalized shared bear position, and a current companion profile (happiness, energy, friendship, totals and routine timestamps). These are game values, not inferred human emotions. No mouse/click/scroll histories, typed keys, page text, AI questions/answers, tab titles or navigation history are recorded. No affection is lost because of time away. Profile backups contain only the game profile; website permissions, browsing data and AI credentials are excluded. Imports are normalized to known fields.

Passive click/scroll events reset an in-memory inactivity clock. Pointer proximity is compared with the pet at most four times per second, without retaining coordinates or targets. Hover/tab visibility controls gentle gestures and counted active time. The extension checks form-focus/type to avoid interruptions; it does not read key values. Perches use a bounded geometry scan and never click underlying objects. Tab activation and completed-load events can restore an already-approved companion; the tab URL is checked transiently for permission/eligibility and not saved. The visual pet is built only in visible tabs. An optional bounded direct-root observer can restore its own removed overlay; it does not observe page contents/subtrees.

AI is optional. It requires a manually started local Node backend and Ollama model. Capture puts selected text or a common webpage query into a preview; nothing is sent until you click Explain simply. Password/email/phone/file inputs are excluded from query capture. Only the text you submit is sent to 127.0.0.1:43187 and forwarded to Ollama at 127.0.0.1:11434. No full page, tab URL/title, history or automatic search tracking is sent. The supplied backend does not log prompts/answers. Initial software/model downloads require Internet access; the configured model runs inference locally. The pairing token is stored only in trusted Chrome session storage and is excluded from profile exports. Pair again after restarting Chrome/backend.

Permissions: activeTab grants temporary page access after toolbar invocation; scripting displays the pet/captures explicitly requested text; storage retains the local values above. Optional HTTP/HTTPS host access enables approved automatic visits; optional 127.0.0.1 access enables the local helper. These permissions technically allow broader page access, so grant only the sites you want. Only the original non-sensitive sprite asset is declared web-accessible.

Hide, pause, quiet mode, individual gesture/routine toggles, disable and automatic-permission removal are available. Uninstalling removes extension storage through Chrome's normal behavior; keep a profile backup if you want to restore it. No hidden updater, startup service or scheduled task is installed. Stop the backend with Ctrl+C and stop Ollama if you no longer want it running.

The download website, Chrome Web Store, browser, Node.js and Ollama are separate products with their own policies. The extension sends no data to its download site. If a store listing is published, its Support hub can contact the publisher. This release is distributed as a ZIP; a Chrome Web Store listing has not yet been published.
