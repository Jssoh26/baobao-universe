# Phase 1: individual sign-in, private couple spaces, protected dashboard

## What changed

| File | Change |
| --- | --- |
| `supabase/migrations/20261202090000_couple_spaces.sql` | Tables: `profiles`, `couples` (name, timezone, together_since), `couple_members` (max 2 per couple, one couple per person), `couple_invites` (hashed, single-use, expiring). RPCs: `create_couple`, `create_couple_invite`, `accept_couple_invite`, `revoke_couple_invite`, `upsert_my_profile`, `get_my_space`. RLS on all of them. |
| `supabase/migrations/20261202090100_scope_existing_content.sql` | Replaces every existing policy on songs, diary, memories and videos with couple-scoped RLS. Adds `couple_id`/`created_by` (diary: `author_id`, `is_shared`). A trigger fills in the owner and keeps it immutable. Diary entries are private by default and only the author can edit them. Legacy entries stay shared. Adds `admin_assign_legacy_content()`. |
| `supabase/migrations/20261202090200_couple_media_storage.sql` | Private `couple-media` bucket with per-couple folder policies. Removes anonymous writes to `memory-images` and any storage policy that isn't restricted to a bucket. |
| `supabase/tests/*` | Supabase-style stubs, a reconstruction of today's schema, 80 assertions across two couples and an outsider, and a runner |
| `app.js` (new) | Sign-in (password or magic link), create or join a space, invite links, Home dashboard, Our Space settings, sign-out clearing |
| `index.html`, `style.css` | Sign-in and setup screens, Home and Our Space pages, account footer in the sidebar, share toggle and author labels in the diary, phone styles |
| `script.js` | Writes now carry `couple_id`. Diary shows every visible entry for a day with its author, and edit/delete appear only on your own entries. Memories upload to the private bucket and display through signed URLs. XSS fixes. The love counter and monthsary read "together since". |
| `tests/web/*` | Playwright smoke test with a mock Supabase client |
| `docs/*`, `package.json`, `README.md` | Review, setup, legacy-content procedure, scripts |

## Checks run

- `npm run test:db`: **80/80** database assertions pass on PostgreSQL 16 with Supabase-style roles.
- `npm run test:web`: browser smoke test passes, including a 375 px phone viewport with no horizontal scroll.
- `npm run check`: JavaScript syntax check.
- The extension's existing tests (`node tests/life.cjs`, `node tests/background.cjs`) pass. The extension isn't changed until Phase 3.

## Still needs a live check

- **Migrations against the real schema.** The live database couldn't be reached from the build environment. Run the export in `LEGACY-CONTENT.md` §1 and share it, or apply to a staging project first.
- **Storage policies.** Real Supabase storage permissions, signed URLs and the bucket MIME and size limits haven't been exercised; the tests use a stub of the storage tables.
- **Real Supabase Auth.** Email confirmation, magic-link redirects and session refresh (the browser test uses a mock client).

## Manual test flow (staging, two browsers or one normal + one private window)

1. **Browser A:** open the site. You only see the sign-in card, with no menu and no songs.
2. Choose **Create account** and sign up as person 1. If **Confirm email** is on, confirm the email, then sign in.
3. Fill in **Your name**, keep **Asia/Singapore**, set **Together since**, then **Create our space**. You land on **Our Space**.
4. Tap **Create invite link**, then **Copy**. Tapping it again makes a new link and cancels the old one.
5. **Browser B:** paste the link. You see the sign-in card with the "You've been invited" note, and the address bar no longer shows the token.
6. Create account 2 and sign in. Enter your name, then **Join our space**. Home shows both names and the day counter.
7. **Browser C (third account):** open the same invite link. Joining fails with "already been used".
8. Run the legacy assignment (`LEGACY-CONTENT.md` §5–6), then refresh both browsers. The old songs, diary, memories and videos all appear.
9. **Diary:**
   - A adds an entry for today with **Share** *off*. B doesn't see it.
   - A edits it and turns **Share** *on*. B sees it, labelled with A's name and a yellow partner dot, with no Edit or Delete buttons.
   - B can edit a "Written together (before accounts)" legacy entry.
10. **Memories:** A uploads a photo. B sees it. Copy the image address and open it in a signed-out window. It stops working once the signed URL expires (1 hour), and a third account's API calls can't list it.
11. **Our Space:** change the timezone and "Together since". Home updates.
12. **Sign out:** you're back at the sign-in card, and private content is cleared from the page.
13. **Phone:** repeat steps 1–6 on a phone. The ☰ menu opens and closes, and no page scrolls sideways.

## Decisions taken (change them if you prefer)

- One couple space per person, at most two members. Shared content is songs, memories and videos (both partners can edit and delete).
- The diary is author-owned and private by default. Existing entries stay shared, and with an unknown author both of you can edit them (see the question below).
- Invite links last 72 hours, work once, and only one can be live at a time.
- New uploads are private (signed URLs). Old public images keep working until you move them.
