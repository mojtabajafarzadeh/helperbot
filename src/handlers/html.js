import { zipSync } from 'fflate';
import { safeName } from '../lib/util.js';
import {
  fetchChecked,
  makeBudget,
  readLimited,
  BudgetError,
  MAX_UPLOAD_BYTES,
} from '../lib/net.js';

// Limits for one /html run. Workers Free allows 50 subrequests per invocation, and
// every fetch (redirects included) counts, so the fetch budget is kept below that,
// with room left for the messenger calls. Total bytes keep the zip within upload size.
const MAX_FETCHES = 30;
const MAX_TOTAL_BYTES = Math.floor(MAX_UPLOAD_BYTES * 0.8);

export async function handleHtml(client, chatId, cmd, opts = {}) {
  const base = new URL(cmd.args.url);
  const maxPages = cmd.args.pages;

  const files = {};
  const visited = new Set();
  const queue = [base.toString()];
  const budget = makeBudget(MAX_FETCHES);
  let totalBytes = 0;

  while (queue.length && Object.keys(files).length < maxPages) {
    const url = queue.shift();
    if (visited.has(url)) continue;
    visited.add(url);

    let res;
    try {
      ({ res } = await fetchChecked(url, {
        guard: !!opts.guard,
        selfHost: opts.selfHost,
        budget,
      }));
    } catch (e) {
      // Budget exhaustion ends the crawl; other failures skip this page.
      if (e instanceof BudgetError) break;
      continue;
    }
    if (!res.ok) continue;

    const ct = res.headers.get('content-type') || '';
    let bytes;
    try {
      bytes = await readLimited(res, MAX_TOTAL_BYTES - totalBytes);
    } catch {
      break; // total byte cap reached
    }
    totalBytes += bytes.byteLength;
    files[pathFor(url, files)] = bytes;

    if (!ct.includes('text/html')) continue;
    const html = new TextDecoder().decode(bytes);
    // Relative links are resolved against the page they appear on, not the start URL.
    for (const link of extractInternalLinks(html, new URL(url), base)) {
      if (!visited.has(link)) queue.push(link);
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
    `صفحات ذخیره‌شده: ${Object.keys(files).length} از ${maxPages}`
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

function extractInternalLinks(html, pageUrl, base) {
  const out = new Set();
  const re = /(?:href|src)=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const ref = m[1];
    if (!ref || ref.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(ref)) continue;
    let u;
    try {
      u = new URL(ref, pageUrl);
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
