# Phase 4: music library, background music, diary

Nothing in this phase touched live Supabase. Existing songs, lyrics and legacy diary entries are unchanged.

## Music

- **Upload:** **Songs → ＋ Upload Song → 🎧 Upload audio**.
  - Accepts MP3, M4A/AAC, WAV, OGG or WEBM, up to 50 MB.
  - A title is required; lyrics are optional.
  - Files go into the private bucket at `couple-media/<couple_id>/music/<random>.<ext>`. If saving the song fails, the uploaded file is removed again.
  - **YouTube link** is still available. Existing YouTube songs and their lyrics play as before.
- **Library:** either partner can upload, play or delete tracks; a deleted track also loses its file. An uploaded track shows its lyrics and offers **▶ Play now** (plays without changing your saved choice).
- **My background music:** on the Songs page, each partner picks one track (on repeat) or a playlist (ticked tracks, in library order). It's saved per person in `music_preferences`. Only uploaded tracks from your own couple's library qualify. Volume and mute are remembered on each device, not on the server.
- **Player:**
  - A bar at the bottom with ▶/⏸, ⏭ skip, 🔇 mute and volume.
  - Nothing is downloaded or played until you press ▶. Reloading never resumes playback by itself.
  - The `<audio>` element lives outside the pages, so moving between Home, Pet, Exercise, Songs, Diary, Memories, Videos and Our Space never interrupts it.
  - Each track gets a 1-hour signed URL; if it expires mid-play, a fresh one is fetched once and playback resumes where it was.
  - The phone lock screen shows the track and play/pause/next controls (Media Session).
  - Starting a YouTube song pauses the background music.
  - Signing out stops it.

## Diary

- **Sharing:** the same calendar and Phase 1 rules. New entries are private by default; the author alone can edit, delete or change sharing; your partner sees an entry only when it's shared.
- **One entry per person per day:** enforced in the database (`diary_one_entry_per_author_day`, authored entries only). Picking a day you already wrote for asks whether to update that entry instead.
- **Emotion required, text optional.** Enforced for new authored entries (`diary_authored_needs_emotion`).
- **Same day:** if you both share an entry for the same day, both show in that day's panel with each author's name, and the calendar marks your partner's with a yellow dot.
- **Quick sharing toggle:** your own entries have **🔒 Make private** / **💞 Share with partner**.
- **Legacy entries** (author unknown) keep the Phase 1 rules: shared, editable by both, and allowed to share a date. Their share toggle is hidden until you confirm who wrote them.
- **Fixed:** on phones the calendar was clipped on the right; an older CSS rule overrode the mobile layout.

## Files

| File | Change |
| --- | --- |
| `supabase/migrations/20261206090000_music_and_diary.sql` | **Songs:** audio columns; a song needs a link or a file (lyrics/link no longer required); uploads must sit in the couple's own music folder. **Background music:** `music_preferences` + `set_my_background_music` / `clear_my_background_music`. **Diary:** one-entry-per-person-per-day index and the emotion check. Stops with a clear message if anyone already has two entries on one day. |
| `index.html`, `script.js` | Upload modal (audio or YouTube), track panel, background-music chooser, player bar, diary rules and the sharing toggle |
| `music.js` (new) | The persistent player |
| `style.css`, `app.js` | Player bar (two rows on small phones, so volume is always there), diary fixes, stopping music on sign-out |
| `supabase/tests/40_phase4_music_diary.test.sql` | 40 assertions |
| `tests/web/real-backend.mjs`, `tests/web/phase4-music-diary.mjs` | Browser test against the real local database and storage policies, with real WAV audio, on desktop and phone |

## Checks run

- **`npm run test:db`:** 80 + 76 + 37 + 40 assertions pass. The 40 new ones cover:
  - **Audio isolation:** the second couple can't list, replace, delete or upload into your music folder, and anon sees nothing.
  - **Background music:** choices are per person; YouTube-only songs and the other couple's tracks are refused.
  - **Diary:** one entry per person per day; the emotion is required; both partners on the same day; only the author can switch sharing; legacy entries are untouched.
- **`npm run test:music-diary-web`** (default Chrome autoplay policy):
  - Uploads, then a playlist that only starts on ▶ and keeps playing across all 8 pages: same file, time advancing.
  - Skip, mute, volume and pause; volume and mute remembered after reload with no autoplay.
  - Your partner's single track on a phone, with every control visible.
  - The second couple can't list, sign, delete or use your tracks.
  - Both partners' diary entries on one day; the one-entry rule; the emotion requirement; private by default; private ↔ shared switching.
  - The calendar, entries and player fit a 375 px screen.
- **Re-run, still passing:** Exercise (`test:exercise-web`, `test:stats-web`, `test:telegram`) and Pet (`test:pets`, `test:pet-web` with the real extension), plus the extension's own tests and `test:web`.

## Staging checks before Google Calendar

Before Phase 5, run these on a staging Supabase project:

1. **Schema export** (`LEGACY-CONTENT.md` §1). Apply all migrations to staging and confirm:
   - `songs.youtube_url` / `lyrics` constraints relax as expected.
   - The `not valid` checks are accepted.
   - No one has two authored diary entries on one day.
2. **The anonymous-access claim** in `REPO-REVIEW.md` is still unverified until the export shows the live policies.
3. **Storage:**
   - Real upload of an MP3 and an M4A (the bucket's MIME allowlist and 50 MB limit).
   - `createSignedUrl(s)` refused for the other couple.
   - Playback with Range requests from the real storage CDN.
   - Expired-URL recovery after an hour.
   - Deleting a track removes the object.
4. **Edge Functions:** deploy `telegram-webhook`, `send-reminders` and `pet-sync` with `--no-verify-jwt`; set secrets; check CORS from GitHub Pages and from the extension; check `functions.invoke` error shapes.
5. **Auth:** email confirmation, magic-link redirect to the Pages URL, invite links across devices.
6. **Telegram live test** (`TELEGRAM-SETUP.md`) and the pg_cron reminder job.
7. **Extension** against staging: point `extension/settings.js` + `manifest.json` at the staging project (`release.py` checks they match), then run the PHASE-3 manual test.
8. **Phones:** Safari/iOS audio, which may stop when the screen locks or the tab is in the background, and Chrome/Android with the lock-screen controls.
9. **Your decision on the legacy diary entries** (who wrote them). Then run `admin_assign_legacy_content` with an author, or update individual entries.
