export const TELEGRAM_API = 'https://api.telegram.org';
export const BALE_API = 'https://tapi.bale.ai';

export function makeClient(apiBase, token) {
  const api = (method, payload) =>
    fetch(`${apiBase}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

  async function sendText(chatId, text, parseMode) {
    const CHUNK = 4000;
    const s = String(text);
    const base = { chat_id: chatId };
    if (parseMode) base.parse_mode = parseMode;
    for (let i = 0; i < s.length; i += CHUNK) {
      await api('sendMessage', {
        ...base,
        text: s.slice(i, i + CHUNK),
      });
    }
  }

  function sendDocumentBytes(chatId, data, filename, caption) {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append(
      'document',
      new Blob([data], { type: 'application/octet-stream' }),
      filename
    );
    if (caption) fd.append('caption', String(caption));
    return fetch(`${apiBase}/bot${token}/sendDocument`, {
      method: 'POST',
      body: fd,
    });
  }

  return { apiBase, token, sendText, sendDocumentBytes };
}
