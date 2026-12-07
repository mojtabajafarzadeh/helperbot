import { decodeHtml } from '../lib/util.js';

export async function handleTg(client, chatId, cmd) {
  const chan = cmd.args.channel;
  if (!chan) return client.sendText(chatId, 'نام کانال را بنویسید.');

  const res = await fetch(`https://t.me/s/${chan}`, { redirect: 'follow' });
  if (!res.ok)
    return client.sendText(chatId, `خواندن کانال ناموفق: HTTP ${res.status}`);

  const html = await res.text();
  const messages = parseMessages(html, cmd.args.count);

  if (!messages.length) {
    return client.sendText(
      chatId,
      'پیامی یافت نشد (کانال خصوصی یا خالی).'
    );
  }

  const out = messages.map((m, i) => `${i + 1}. ${m}`).join('\n\n');
  return client.sendText(chatId, `📢 @${chan} — آخرین پیام‌ها:\n\n${out}`);
}

function parseMessages(html, count) {
  const out = [];
  const re =
    /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html)) && out.length < count) {
    const t = decodeHtml(m[1])
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t) out.push(t);
  }
  return out.slice(0, count);
}
