import { bytesToMB } from '../lib/util.js';
import { readLimited } from '../lib/net.js';

export async function handleGh(client, chatId, cmd) {
  if (cmd.error) {
    return client.sendText(chatId, 'فرمت ریپو باید owner/repo باشد.');
  }
  const [owner, repo] = cmd.args.repo.split('/');

  let branch = 'main';
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
    if (r.ok) {
      const j = await r.json();
      if (j.default_branch) branch = j.default_branch;
    }
  } catch {
    /* ادامه با main */
  }

  const url = `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${branch}`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok)
    return client.sendText(chatId, `کلون ناموفق: HTTP ${res.status}`);

  const buf = await readLimited(res);
  const filename = `${owner}-${repo}-${branch}.zip`;
  return client.sendDocumentBytes(
    chatId,
    buf,
    filename,
    `شاخه ${branch} — ${bytesToMB(buf.length)}`
  );
}
