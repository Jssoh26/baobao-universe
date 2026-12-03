# baobao-universe
A place to record down our relationship — now a private space for two:
individual sign-in, an invite link for your partner, songs, diary,
memories and monthly videos that only the two of you can see, and a
Telegram exercise challenge with carry-over and daily reminders.

- Review and roadmap: [docs/REPO-REVIEW.md](docs/REPO-REVIEW.md)
- Setup and environment variables: [docs/SETUP.md](docs/SETUP.md)
- Moving existing content into your space: [docs/LEGACY-CONTENT.md](docs/LEGACY-CONTENT.md)
- Phase 1 changes and manual test flow: [docs/PHASE-1.md](docs/PHASE-1.md)
- Phase 2 exercise challenge: [docs/PHASE-2.md](docs/PHASE-2.md)
- Phase 2b exercise stats: [docs/PHASE-2B.md](docs/PHASE-2B.md)
- Phase 3 Xiaobaobao pet + Chrome extension sync: [docs/PHASE-3.md](docs/PHASE-3.md)
- Phase 4 music library, background player and diary: [docs/PHASE-4.md](docs/PHASE-4.md)
- Phase 5 read-only Google Calendar + setup and staging test: [docs/PHASE-5.md](docs/PHASE-5.md)
- Diary stopgap for production (prepared, not applied): [docs/STOPGAP-DIARY.md](docs/STOPGAP-DIARY.md)
- Launch plan for the full migration: [docs/LAUNCH-PLAN.md](docs/LAUNCH-PLAN.md)
- Telegram bot, webhook and reminder setup: [docs/TELEGRAM-SETUP.md](docs/TELEGRAM-SETUP.md)

Database changes live in `supabase/migrations` (apply with `supabase db push`,
staging first). `songs.sql` is the original songs table, kept for reference.

```bash
npm run check      # syntax
npm run test:db    # migrations + RLS on a local PostgreSQL (two couples)
npm run test:telegram      # bot + reminders against the local DB, mock Telegram
npm run test:web           # browser smoke test with a mock Supabase client
npm run test:exercise-web  # exercise page against the local DB
npm run test:stats-web     # stats dashboard against the local DB
npm run test:extension     # the Chrome extension's own tests (extension/)
npm run test:pets          # pet sync: website + real extension background vs local DB
npm run test:pet-web       # Pet page + the real extension loaded in Chromium
npm run test:music-diary-web  # uploads, background player, diary vs local DB + storage policies
npm run test:calendar      # Google Calendar handler vs local DB + mock Google
npm run test:calendar-web  # Calendar page, two time zones, sharing changes, two couples
```
