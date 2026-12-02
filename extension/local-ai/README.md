# Optional local AI — Xiaobaobao Version 2

The bear, games, themes, and timers work without this backend. AI explanations require the following local setup on your own PC. Nothing is installed or started automatically.

1. Install Node.js 20 or later from https://nodejs.org and Ollama from https://ollama.com/download . Review their installers and model terms yourself.
2. In a terminal, download and warm the small default model:
   ollama run gemma3:1b
   Type /bye after it replies. Keep Ollama running. If your PC is slow, the request may exceed the 25-second model timeout; warm the model first or try another local model with --model.
3. Load the extension folder in Chrome. Find its 32-letter ID at chrome://extensions (Developer mode on), or in the extension popup’s Pair local AI section.
4. Open a terminal in this local-ai folder and run:
   node server.mjs --extension-id YOUR_32_LETTER_EXTENSION_ID
   Alternatively, double-click START-LOCAL-AI.cmd on Windows and paste that ID when asked.
5. Keep that terminal open. It prints a random pairing code. In the extension popup, expand Pair local AI, paste the code, and click Pair local AI. Approve the localhost permission prompt. The code is stored only in Chrome session storage; pair again after restarting Chrome/backend.
6. Type a question in the AI box, or select text on a webpage and click Use selected text / search query. Review the text, then click Explain simply.

Chrome’s address bar cannot be read. Query capture only checks selected text and common webpage search fields; if none is found, paste/type the query yourself. Password/email/phone inputs are excluded. Selecting text may contain sensitive material: review it before sending, even to a local model.

The helper binds only to 127.0.0.1:43187 and calls Ollama only at 127.0.0.1:11434. It checks the host, extension origin when present, a session token, request size, and one-request-at-a-time limit. It does not log queries or answers. No cloud AI is configured. Initial software/model downloads require Internet access. Inference is local with the supplied default model. Do not expose either service to the Internet or enable wildcard Ollama origins.

Stop the backend with Ctrl+C. No Windows service, startup entry, scheduled task, or native messaging host is installed. This is a manually launched local process, not an always-running hidden application.

Answers are model-generated and may be wrong. The helper has no browser-control tools, live search access, or automatic page-reading feature. A small model is suitable for short, simple explanations; it is not guaranteed to solve complex coursework reliably.

Verification: node test-server.mjs checks authentication, origin/host restrictions, input limits, and the request/answer contract against a mocked model. Actual model speed and answer quality must be checked on your PC.
