import { MAX_UPLOAD_BYTES, TooLargeError, partsSize } from './net.js';

export const TELEGRAM_API = 'https://api.telegram.org';
export const BALE_API = 'https://tapi.bale.ai';

// A failed Bot API call: no answer, HTTP error, or ok: false.
export class ApiError extends Error {}

export function makeClient(apiBase, token) {
  // Calls one Bot API method and returns its result. Throws ApiError unless the
  // answer is HTTP 2xx with ok: true.
  async function call(method, init, what) {
    let res;
    try {
      res = await fetch(`${apiBase}/bot${token}/${method}`, init);
    } catch {
      throw new ApiError(`${what}: اتصال به پیام‌رسان برقرار نشد.`);
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* not JSON: body stays null and is reported below */
    }
    if (!res.ok || body?.ok !== true) {
      const desc = body?.description || `HTTP ${res.status}`;
      throw new ApiError(`${what}: ${desc}`);
    }
    return body.result;
  }

  async function sendText(chatId, text, parseMode) {
    const CHUNK = 4000;
    const s = String(text);
    const base = { chat_id: chatId };
    if (parseMode) base.parse_mode = parseMode;
    let i = 0;
    while (i < s.length) {
      let end = Math.min(i + CHUNK, s.length);
      // Never split a surrogate pair (an emoji) across two messages: each half alone is
      // invalid UTF-8, so move the boundary back one code unit and keep the pair whole.
      const last = s.charCodeAt(end - 1);
      if (end < s.length && last >= 0xd800 && last <= 0xdbff) end--;
      await call(
        'sendMessage',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...base, text: s.slice(i, end) }),
        },
        'ارسال پیام ناموفق بود'
      );
      i = end;
    }
  }

  // data: one Uint8Array, or the chunks from readLimitedParts (used as they are, so the
  // file is not joined into another copy first).
  async function sendDocumentBytes(chatId, data, filename, caption) {
    const parts = Array.isArray(data) ? data : [data];
    if (partsSize(parts) > MAX_UPLOAD_BYTES) throw new TooLargeError();
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append(
      'document',
      new Blob(parts, { type: 'application/octet-stream' }),
      filename
    );
    if (caption) fd.append('caption', String(caption));
    return call(
      'sendDocument',
      { method: 'POST', body: fd },
      'ارسال فایل ناموفق بود'
    );
  }

  return { apiBase, token, sendText, sendDocumentBytes };
}
