const SUPABASE_URL = "https://xobbrvxbbbdokvgfvsga.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_BlrpkMwbZHplsSVI0BroUw_teaFwUeF";

// Public bot username (without @), used for "Open Telegram" links.
// Leave empty until the bot exists; the page then shows the code to send.
const TELEGRAM_BOT_USERNAME = "";

const db = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY
);