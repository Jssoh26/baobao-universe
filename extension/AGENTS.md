# Maintaining Xiaobaobao

Read STYLE-GUIDE.md before any visual change. It records the exact user-provided pixel-art reference and mouth constraint. Do not replace it with generated/smooth bear art. New motion should use the original frame atlas and body transforms; keep the tiny straight mouth, collar, proportions and palette.

Preserve existing local profile identity, extension ID and settings when releasing an update. Bump the manifest, settings.js, popup version and website download/changelog together. Do not republish changed bytes under a version already delivered to users.

Keep browser permissions optional and narrow. Local AI is explicit opt-in and user-reviewed text only. Do not read passwords, log browsing/activity, add background inference, native startup services or silent installers. Cloud sync exists only as the opt-in, revocable Baobao Universe link (sync.js, requested by the owner in 2.1.0). It may send only the pet game profile, accessory and care actions to the configured pet-sync endpoint after the user links. Never sync site permissions, position, preferences, AI credentials or browsing data, and never contact the server before linking. Courtesy and assistance must never depend on friendship level. Do not punish absence.

Keep work bounded: visible-only lazy UI, no hidden/paused animation loop, ~6 idle/~2 sleeping updates per second, active motion around 30fps, throttled proximity checks, bounded perch scan and globally bounded script injection. Test naps with simulated times, not real waiting. Describe actual testing limits honestly.

life.js is also the server's rulebook: after changing it, regenerate supabase/functions/_shared/xiaobaobao-life.mjs in the website repo (node scripts/build-life-module.mjs). Run node tests/life.cjs, node tests/background.cjs, node tests/sync.cjs, node local-ai/test-server.mjs and JavaScript syntax checks. Before shipping, verify runtime sprite pixels against the supplied original and check that no generated replacement atlas is packaged. Update README, privacy/performance notes and public website changelog before deployment.
