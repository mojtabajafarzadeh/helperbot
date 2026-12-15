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
// The total mirror size is 80% of the effective cap, so the zip stays sendable.
const totalBytesCapFor = (maxBytes) =>
  Math.floor((maxBytes ?? MAX_UPLOAD_BYTES) * 0.8);
// Static files: fetched after the requested pages, with whatever budget is left.
const ASSET_RE = /\.(css|js|mjs|map|json|woff2?|ttf|eot)$/i;

// Releases a response body that will not be read, so its connection is not held open.
async function discard(res) {
  try {
    await res.body?.cancel();
  } catch {
    /* body already consumed or closed */
  }
}

export async function handleHtml(client, chatId, cmd, opts = {}) {
  let base;
  try {
    base = new URL(cmd.args.url);
  } catch {
    return client.sendText(chatId, 'لینک نامعتبر است.');
  }
  if (!['http:', 'https:'].includes(base.protocol)) {
    return client.sendText(chatId, 'فقط لینک http/https مجاز است.');
  }
  const maxPages = cmd.args.pages;
  const maxTotalBytes = totalBytesCapFor(opts.maxBytes);

  const files = {};
  const visited = new Set();
  // Two frontiers over one budget: the requested pages go first, so a <head> full of
  // stylesheets and scripts cannot starve the page quota; assets get what is left.
  const pageQueue = [base.toString()];
  const assetQueue = [];
  // Final URLs already processed. An alias that redirects to a page that was already
  // stored is not stored, counted or crawled a second time.
  const savedFinal = new Set();
  const budget = makeBudget(MAX_FETCHES);
  let totalBytes = 0;
  // Only text/html responses use the page quota. CSS/JS assets are still saved within
  // the fetch and byte budgets, but they must not use up one of the requested pages.
  let pages = 0;
  // Same-origin checks and link resolution use the final URL of the first page, so a
  // redirect on the start URL (http→https, www→apex, trailing slash) does not break
  // the crawl.
  let crawlBase = null;

  while (pageQueue.length || assetQueue.length) {
    // Pages first. Assets are drained only once no page is waiting or the quota is full.
    const fromAssets = pageQueue.length === 0 || pages >= maxPages;
    const queue = fromAssets ? assetQueue : pageQueue;
    if (!queue.length) break;

    const url = queue.shift();
    if (visited.has(url)) continue;
    visited.add(url);

    let res;
    let finalUrl;
    try {
      ({ res, url: finalUrl } = await fetchChecked(url, {
        guard: !!opts.guard,
        selfHost: opts.selfHost,
        budget,
      }));
    } catch (e) {
      // Budget exhaustion ends the crawl; other failures skip this page.
      if (e instanceof BudgetError) break;
      continue;
    }
    if (!crawlBase) crawlBase = finalUrl;

    // A redirect can land on a page already stored: skip it before reading the body,
    // storing it, counting it or crawling its links again.
    const finalKey = finalUrl.toString();
    if (savedFinal.has(finalKey)) {
      await discard(res);
      continue;
    }
    visited.add(finalKey);
    if (!res.ok) {
      await discard(res);
      continue;
    }

    const isHtml = (res.headers.get('content-type') || '').includes('text/html');
    // An asset that turns out to be a page must not push past the requested pages.
    if (isHtml && pages >= maxPages) {
      await discard(res);
      continue;
    }

    let bytes;
    try {
      bytes = await readLimited(res, maxTotalBytes - totalBytes);
    } catch {
      break; // total byte cap reached
    }
    totalBytes += bytes.byteLength;
    // Saved under the path after redirects: /dir → /dir/ becomes dir/index.html.
    files[pathFor(finalUrl, files, isHtml)] = bytes;
    // Recorded only once the page is really stored: a transient failure must not let a
    // redirect alias poison the dedupe and lose the page on its next visit.
    savedFinal.add(finalKey);

    if (!isHtml) continue;
    pages++;
    const html = new TextDecoder().decode(bytes);
    // Relative links are resolved against the page they appear on, not the start URL.
    for (const link of extractInternalLinks(html, finalUrl, crawlBase)) {
      if (visited.has(link)) continue;
      if (ASSET_RE.test(new URL(link).pathname)) assetQueue.push(link);
      else pageQueue.push(link);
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
    `صفحات ذخیره‌شده: ${pages} از ${maxPages}`
  );
}

function pathFor(url, files, isHtml) {
  const u = new URL(url);
  let p = u.pathname && u.pathname !== '/' ? u.pathname : '/';
  if (p.endsWith('/')) {
    p += 'index.html';
  } else if (isHtml && !/\.[a-z0-9]+$/i.test(p)) {
    // Extensionless HTML pages get an /index.html tail, so /blog stays a folder
    // and browsers open the saved page as HTML.
    p += '/index.html';
  }
  let key = p.replace(/^\//, '');
  if (u.search) {
    const suffix = '_' + hash(u.search);
    // The query hash goes before the extension: blog/index.html?p=2 becomes
    // blog/index_<hash>.html, never blog/index.html_<hash>.
    const dot = key.lastIndexOf('.');
    const slash = key.lastIndexOf('/');
    key = dot > slash ? key.slice(0, dot) + suffix + key.slice(dot) : key + suffix;
  }
  const orig = key;
  let i = 1;
  while (files[key] || collides(files, key)) key = `${orig}-${i++}`;
  return key;
}

// A zip entry cannot be both a file and a folder. Reject any candidate that is a
// folder prefix of an existing entry, or has an existing entry as a folder prefix.
function collides(files, key) {
  const parts = key.split('/');
  let prefix = '';
  for (let i = 0; i < parts.length - 1; i++) {
    prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
    if (Object.hasOwn(files, prefix)) return true;
  }
  const folder = key + '/';
  return Object.keys(files).some((existing) => existing.startsWith(folder));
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
