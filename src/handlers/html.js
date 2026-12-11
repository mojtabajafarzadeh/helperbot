import { zipSync } from 'fflate';
import { safeName } from '../lib/util.js';
import { fetchChecked } from '../lib/net.js';

export async function handleHtml(client, chatId, cmd, opts = {}) {
  const base = new URL(cmd.args.url);
  const maxDepth = cmd.args.depth;

  const files = {};
  const visited = new Set();
  const queue = [{ url: base.toString(), depth: 1 }];

  while (queue.length) {
    const { url, depth } = queue.shift();
    if (depth > maxDepth || visited.has(url)) continue;
    visited.add(url);

    let res;
    try {
      ({ res } = await fetchChecked(url, { guard: !!opts.guard, selfHost: opts.selfHost }));
    } catch {
      continue;
    }
    if (!res.ok) continue;

    const ct = res.headers.get('content-type') || '';
    const bytes = new Uint8Array(await res.arrayBuffer());
    files[pathFor(url, files)] = bytes;

    if (!ct.includes('text/html')) continue;
    const html = new TextDecoder().decode(bytes);
    for (const link of extractInternalLinks(html, base)) {
      if (!visited.has(link)) queue.push({ url: link, depth: depth + 1 });
    }
  }

  if (!Object.keys(files).length) {
    return client.sendText(chatId, 'چیزی برای میرور یافت نشد.');
  }

  const zip = zipSync(files);
  const name = safeName(base.hostname.replace(/^www\./, ''), 'site') + '-mirror.zip';
  return client.sendDocumentBytes(
    chatId,
    zip,
    name,
    `صفحات خزش‌شده: ${visited.size}`
  );
}

function pathFor(url, files) {
  const u = new URL(url);
  let p = u.pathname && u.pathname !== '/' ? u.pathname : '/index.html';
  if (p.endsWith('/')) p += 'index.html';
  let key = p.replace(/^\//, '');
  if (u.search) key += '_' + hash(u.search);
  const orig = key;
  let i = 1;
  while (files[key]) key = `${orig}-${i++}`;
  return key;
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

function extractInternalLinks(html, base) {
  const out = new Set();
  const re = /(?:href|src)=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const ref = m[1];
    if (!ref || ref.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(ref)) continue;
    let u;
    try {
      u = new URL(ref, base);
    } catch {
      continue;
    }
    if (u.origin !== base.origin) continue;
    if (!['http:', 'https:'].includes(u.protocol)) continue;
    if (/\.(png|jpe?g|gif|webp|svg|ico|mp4|mp3|webm|woff2?|ttf|eot|pdf|zip|7z|rar|gz)$/i.test(u.pathname)) continue;
    u.hash = '';
    out.add(u.toString());
  }
  return [...out];
}
