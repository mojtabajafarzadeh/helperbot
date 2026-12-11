import { decodeHtml } from '../lib/util.js';

// t.me/s shows about 20 messages per page, oldest first. Older pages are requested
// with ?before=<lowest id seen so far>. The page cap bounds the subrequests per command.
const MAX_PAGES = 8;
const POST_RE = /data-post="[^"]*\/(\d+)"/g;
const TEXT_OPEN_RE = /<div class="tgme_widget_message_text[^"]*"[^>]*>/;

export async function handleTg(client, chatId, cmd) {
  const chan = cmd.args.channel;
  if (!chan) return client.sendText(chatId, 'نام کانال را بنویسید.');

  let messages;
  try {
    messages = await collectMessages(chan, cmd.args.count);
  } catch (e) {
    return client.sendText(chatId, e.message);
  }

  if (!messages.length) {
    return client.sendText(
      chatId,
      'پیامی یافت نشد (کانال خصوصی یا خالی).'
    );
  }

  const out = messages.map((m, i) => `${i + 1}. ${m}`).join('\n\n');
  return client.sendText(chatId, `📢 @${chan} — آخرین پیام‌ها:\n\n${out}`);
}

// Returns up to `count` text messages, oldest to newest. Messages without text
// (media only) are skipped and do not count toward `count`.
export async function collectMessages(chan, count) {
  const byId = new Map();
  let before = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    let posts;
    try {
      posts = parsePage(await fetchPage(chan, before));
    } catch (e) {
      if (page === 0) throw e;
      break; // keep what the earlier pages gave
    }

    let added = 0;
    for (const p of posts) {
      if (!byId.has(p.id)) {
        byId.set(p.id, p);
        added++;
      }
    }
    // Nothing new means Telegram ignored ?before, so stop instead of looping.
    if (!added) break;

    const withText = [...byId.values()].filter((p) => p.text);
    if (withText.length >= count) break;
    before = Math.min(...byId.keys());
  }

  return [...byId.values()]
    .filter((p) => p.text)
    .sort((a, b) => a.id - b.id)
    .slice(-count)
    .map((p) => p.text);
}

async function fetchPage(chan, before) {
  const url = `https://t.me/s/${chan}${before == null ? '' : `?before=${before}`}`;
  let res;
  try {
    res = await fetch(url, { redirect: 'follow' });
  } catch (e) {
    throw new Error(`خواندن کانال ناموفق: ${e.message}`);
  }
  if (!res.ok) throw new Error(`خواندن کانال ناموفق: HTTP ${res.status}`);
  return res.text();
}

// Each message starts at its data-post attribute and runs up to the next one.
export function parsePage(html) {
  const starts = [...html.matchAll(POST_RE)];
  return starts.map((m, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : html.length;
    return { id: Number(m[1]), text: messageText(html.slice(m.index, end)) };
  });
}

function messageText(block) {
  const open = TEXT_OPEN_RE.exec(block);
  if (!open) return '';
  return htmlToText(innerMarkup(block, open.index + open[0].length));
}

// The markup from `start` up to the </div> that closes the element opened just before
// it. Nested divs are counted, so a message with inner markup is not cut short.
function innerMarkup(s, start) {
  const re = /<div\b[^>]*>|<\/div>/gi;
  re.lastIndex = start;
  let depth = 1;
  let m;
  while ((m = re.exec(s))) {
    if (m[0].startsWith('</')) {
      depth--;
      if (depth === 0) return s.slice(start, m.index);
    } else {
      depth++;
    }
  }
  return s.slice(start);
}

// Line breaks become "\n" and tags are removed first. Entities are decoded last, so
// an encoded "&lt;b&gt;" stays visible text and is not read as a tag.
export function htmlToText(markup) {
  const decoded = decodeHtml(
    markup
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]*>/g, '')
  );
  return decoded
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
