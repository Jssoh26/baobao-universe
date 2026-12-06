# Telegram bot, webhook and reminder scheduler: setup

Do this on **staging first**. It needs:
- the Phase 1 and Phase 2 migrations applied
- the Supabase CLI, logged in and linked (`supabase link --project-ref <ref>`)

Values written in `<angle brackets>` are placeholders for you to fill in.

## 1. Create the bot (BotFather)

1. In Telegram, open **@BotFather** and send `/newbot`.
2. Pick a display name (e.g. *Baobao Coach*) and a username ending in `bot` (e.g. `BaobaoUniverseBot`).
3. Copy the **token** BotFather sends. Keep it secret: it controls the bot.
4. Send `/setprivacy`, choose your bot, then choose **Disable**. With privacy on, the bot can't see replies like `/log situps 15` to your video in the group. The bot itself ignores any group message that isn't a command.
5. Send `/setjoingroups`, choose your bot, then choose **Enable** (needed to add it to your group). After your group is linked you can set this back to **Disable** so nobody adds it elsewhere. It only accepts check-ins from linked groups anyway.
6. Optional: send `/setcommands`, choose your bot, and paste:
   ```
   log - Log reps, e.g. /log situps 15 (reply to your video)
   today - Today's balance
   undo - Remove your latest check-in from today
   checkin - Guided check-in (in DM)
   link - Link your account with a code from the website
   linkgroup - Link this group with a code from the website
   help - How it works
   ```

## 2. Secrets

Generate two random secrets, one for the webhook and one for the scheduler:

```bash
openssl rand -hex 32
```

```bash
openssl rand -hex 32
```

Copy `supabase/functions/.env.example` to `supabase/functions/.env` and fill in:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_BOT_USERNAME`
- `TELEGRAM_WEBHOOK_SECRET`
- `REMINDER_CRON_SECRET`
- `APP_BASE_URL`

`.env` is git-ignored. Then upload them:

```bash
supabase secrets set --env-file supabase/functions/.env
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions automatically. The service-role key never leaves the server.

## 3. Deploy the two functions

Telegram and pg_cron can't send a Supabase login token, so JWT checking is turned off for these two functions. Each one checks its own secret instead.

```bash
supabase functions deploy telegram-webhook --no-verify-jwt
```

```bash
supabase functions deploy send-reminders --no-verify-jwt
```

## 4. Point Telegram at the webhook

Run this once. Replace the placeholders, or export them as environment variables first.

```bash
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d url="https://<project-ref>.supabase.co/functions/v1/telegram-webhook" \
  -d secret_token="$TELEGRAM_WEBHOOK_SECRET" \
  -d allowed_updates='["message","callback_query"]' \
  -d drop_pending_updates=true
```

Check it:

```bash
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo"
```

`pending_update_count` should be 0, and there should be no `last_error_message`. A request without the right `secret_token` header gets a `401`.

## 5. Schedule reminders (runs on the server)

1. **Database → Extensions:** enable **pg_cron** and **pg_net** (the SQL below also tries).
2. Open `supabase/admin/schedule_reminders.sql`. Replace `<project-ref>` and `<REMINDER_CRON_SECRET>`, then run it in the SQL editor. It stores the URL and secret in **Vault** and runs every 5 minutes.
3. Check it after 5 minutes:
   ```sql
   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
   select status_code, content from net._http_response order by created desc limit 5;
   ```
   A healthy run returns `{"due":0,"sent":0,"failed":0}` (or counts) with status 200.

Each person gets at most one reminder per day, in the couple's timezone, sent within 3 hours after their chosen time. A failed send is retried up to 3 times.

## 6. Website

Set `TELEGRAM_BOT_USERNAME` in `supabase.js` to the bot's username (without `@`). The Exercise page then shows **Open Telegram** buttons. If it's empty, the page shows the code to send instead.

## Live test with your partner (about 10 minutes)

1. **Both of you, on the website: Exercise.**
   - **You:** add Sit-ups 20.
   - **Your partner:** add Push-ups 10.
2. **Both:** tap **Link my Telegram** → **Open Telegram** → **Start**. The bot replies "Linked! Hi …".
3. **Make the group:** create a private Telegram group with the two of you and add the bot. One of you taps **Link our group** on the website and posts the `/linkgroup CODE` it shows into the group. The bot replies "This group is now linked".
4. **You:** post a short video in the group, then reply to it with `/log situps 15`. The bot replies "Logged 15 Sit-ups … 🎥 video saved" and shows **5 to go**.
5. **Your partner:** reply to *your* video with `/log pushups 7`. The bot refuses ("reply to your own video").
6. **Your partner:** post their own video with the caption `/log pushups 7`. The bot shows **3 to go**.
7. **Either of you:** send `/today` in the group to see both balances. Then `/undo`, then `/log pushups 7` again.
8. **In a DM with the bot:** `/checkin` → send a video → tap an exercise → tap a number. Tap the number a second time; it should not count twice.
9. **Website:** tap **Refresh**. Both boards show the same numbers and the 🎥 check-ins. Use **Fix** on one of your own check-ins and watch the balance change. Your partner's check-ins have no Fix or Remove buttons.
10. **Reminders:** set yours a few minutes ahead with **DM**, and your partner's with **group**. Within 5 minutes of that time, each reminder arrives once.
11. **Carry-over, next day:** if your partner did only 7 of 10 push-ups, their board and reminder show *10 today + 3 carried over = 13 due*.

If the bot stays silent, run `getWebhookInfo` (step 4) and check **Edge Functions → telegram-webhook → Logs**.
