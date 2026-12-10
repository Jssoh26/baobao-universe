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

  // Reads a file the person sent (e.g. a food photo) into memory. Nothing is
  // written to disk; the caller drops the bytes after use.
  async function downloadFile(fileId, maxBytes = 5 * 1024 * 1024) {
    const file = await call("getFile", { file_id: fileId });
    if (!file?.file_path) throw new Error("Telegram getFile returned no path");
    if (file.file_size && file.file_size > maxBytes) {
      const error = new Error("file too large");
      error.tooLarge = true;
      throw error;
    }
    const response = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    if (!response.ok) throw new Error(`Telegram file download failed: ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > maxBytes) {
      const error = new Error("file too large");
      error.tooLarge = true;
      throw error;
    }
    return { bytes, path: file.file_path };
  }

  return { call, downloadFile };
}

export function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// JPEG/PNG/WebP/GIF by magic bytes (Telegram photos are JPEG).
export function imageMediaType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  return null;
}
