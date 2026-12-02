// Minimal Telegram Bot API client. Works in Deno (Edge Functions) and Node 18+.
export function createTelegramApi(token, fetchImpl = fetch) {
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const base = `https://api.telegram.org/bot${token}/`;

  async function call(method, payload = {}) {
    const response = await fetchImpl(base + method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok === false) {
      const error = new Error(`Telegram ${method} failed: ${body.description || response.status}`);
      error.telegram = body;
      throw error;
    }
    return body.result;
  }

  return { call };
}
