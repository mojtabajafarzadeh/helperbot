import { safeName, bytesToMB } from '../lib/util.js';
import { fetchChecked, readLimitedParts, partsSize, UnsafeTargetError } from '../lib/net.js';

export async function handleDl(client, chatId, cmd, opts = {}) {
  let parsed;
  try {
    parsed = new URL(cmd.args.url);
  } catch {
    return client.sendText(chatId, 'لینک نامعتبر است.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return client.sendText(chatId, 'فقط لینک http/https مجاز است.');
  }

  let res;
  let finalUrl;
  try {
    ({ res, url: finalUrl } = await fetchChecked(parsed.toString(), {
      guard: !!opts.guard,
      selfHost: opts.selfHost,
    }));
  } catch (e) {
    if (e instanceof UnsafeTargetError) return client.sendText(chatId, e.message);
    throw e;
  }
  if (!res.ok)
    return client.sendText(chatId, `دانلود ناموفق: HTTP ${res.status}`);

  const parts = await readLimitedParts(res, opts.maxBytes);
  const size = partsSize(parts);
  const name = fileName(res, finalUrl);
  return client.sendDocumentBytes(
    chatId,
    parts,
    name,
    `حجم فایل: ${bytesToMB(size)}`
  );
}

// The server's Content-Disposition name wins; otherwise the last segment of the final
// URL (after redirects) is used, so /download?id=1 → /files/report.pdf is named right.
function fileName(res, finalUrl) {
  const fromHeader = contentDispositionName(res.headers.get('content-disposition') || '');
  const last = finalUrl.pathname.split('/').pop() || '';
  const name = safeName(fromHeader || percentDecode(last));
  // A name made only of dots (a header of "..") is not a usable file name.
  return /^\.+$/.test(name) ? 'file' : name;
}

// Supports both filename="…" and the RFC 5987 form filename*=UTF-8''…
function contentDispositionName(value) {
  if (!value) return '';
  const extended = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(value);
  if (extended) {
    const name = percentDecode(extended[1].trim().replace(/^"|"$/g, ''));
    if (name) return name;
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(value);
  if (plain) return (plain[1] ?? plain[2] ?? '').trim();
  return '';
}

function percentDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
