// Runs the google-calendar handler inside the widget function for one user.
// The handler only accepts a key minted here for that single call (it is
// never sent over the network), so it can't be used to read anyone else.
export function createInProcessCalendar(makeHandler) {
  const pending = new Map();
  const handler = makeHandler(async (key) => pending.get(key) ?? null);

  return async function calendarEvents(userId, { from, days }) {
    const key = `widget:${crypto.randomUUID()}`;
    pending.set(key, userId);
    try {
      const response = await handler(new Request("https://widget.internal/functions/v1/google-calendar", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ op: "events", from, days }),
      }));
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `calendar ${response.status}`);
      return body;
    } finally {
      pending.delete(key);
    }
  };
}
