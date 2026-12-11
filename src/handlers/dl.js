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
  try {
    ({ res } = await fetchChecked(parsed.toString(), {
      guard: !!opts.guard,
      selfHost: opts.selfHost,
    }));
  } catch (e) {
    if (e instanceof UnsafeTargetError) return client.sendText(chatId, e.message);
    throw e;
  }
  if (!res.ok)
    return client.sendText(chatId, `دانلود ناموفق: HTTP ${res.status}`);

  const parts = await readLimitedParts(res);
  const size = partsSize(parts);
  const name = safeName(parsed.pathname.split('/').pop() || 'file');
  return client.sendDocumentBytes(
    chatId,
    parts,
    name,
    `حجم فایل: ${bytesToMB(size)}`
  );
}
