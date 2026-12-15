import { bytesToMB } from '../lib/util.js';
import { readLimitedParts, partsSize } from '../lib/net.js';

// codeload serves the repository's default branch at /zip/HEAD, so no API lookup is
// needed (it also avoids api.github.com's rate limit and an extra subrequest).
export async function handleGh(client, chatId, cmd, opts = {}) {
  if (cmd.error) {
    return client.sendText(chatId, 'فرمت ریپو باید owner/repo باشد.');
  }
  const [owner, repo] = cmd.args.repo.split('/');

  const url = `https://codeload.github.com/${owner}/${repo}/zip/HEAD`;
  const res = await fetch(url, { redirect: 'follow' });
  if (res.status === 404) {
    return client.sendText(chatId, 'ریپو پیدا نشد یا خصوصی است.');
  }
  if (!res.ok)
    return client.sendText(chatId, `کلون ناموفق: HTTP ${res.status}`);

  const parts = await readLimitedParts(res, opts.maxBytes);
  const size = partsSize(parts);
  const filename = `${owner}-${repo}.zip`;
  return client.sendDocumentBytes(
    chatId,
    parts,
    filename,
    `شاخه پیش‌فرض — ${bytesToMB(size)}`
  );
}
