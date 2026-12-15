// ───── متغیرهای محیطی (env) که ورکر می‌خواند ─────
// همه اختیاری‌اند: خالی گذاشتن هرکدام deploy را نمی‌شکند و آن بخش غیرفعال می‌ماند.
// در داشبورد: Workers & Pages → helperbot → Settings → Variables and Secrets
// یا با CLI: npx wrangler secret put <NAME>
//
// بایندینگ‌ها (توسط Wrangler ساخته می‌شوند، مقدار دستی نمی‌خواهند):
//   BOT_KV   KV Namespace — حالت private/public، dedupe آپدیت‌ها و شمارنده rate-limit
//   UPDATES  Queue        — صف پردازش پس‌زمینه؛ نامش باید <worker-name>-updates باشد
//
// سکرت‌های پلتفرم‌ها (هر پلتفرم فقط با هر دو مقدار با هم فعال می‌شود):
//   TG_BOT_TOKEN        توکن ربات تلگرام از @BotFather
//   TG_WEBHOOK_SECRET   رشته دلخواه؛ در هدر X-Telegram-Bot-Api-Secret-Token بررسی می‌شود
//   BALE_BOT_TOKEN      توکن ربات بله از @BotFather بله
//   BALE_WEBHOOK_SECRET رشته دلخواه؛ بخشی از مسیر وب‌هوک بله (/webhook/bale/<secret>)
//
// متغیرهای کنترل دسترسی (plain var، لیست شناسه عددی با کاما؛ دستور /id شناسه خودت را نشان می‌دهد):
//   ADMIN_TG_IDS        شناسه ادمین‌های تلگرام
//   ALLOWED_TG_IDS      شناسه کاربران مجاز تلگرام
//   ADMIN_BALE_IDS      شناسه ادمین‌های بله
//   ALLOWED_BALE_IDS    شناسه کاربران مجاز بله
//   RATE_LIMIT_PER_HOUR سقف درخواست هر کاربر در ساعت در حالت public (پیش‌فرض: 10)
//
// اختیاری برای اسکریپت دستی/قدیمی (در حالت عادی لازم نیست؛ /setup آدرس را از خود درخواست می‌گیرد):
//   WORKER_URL          آدرس عمومی ورکر برای تلگرام
//   BALE_WORKER_URL     آدرس عمومی ورکر برای بله

import { PLATFORMS, webhookPath } from './lib/platforms.js';
import { processUpdate } from './lib/dispatch.js';
import { makeClient } from './lib/telegram.js';
import { safeEqual } from './lib/util.js';
import { MAX_ATTEMPTS } from './lib/constants.js';

export default {
  // Webhook: validate the request, enqueue the update, return 200 at once.
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/setup' && request.method === 'GET') {
      return handleSetup(request, env);
    }
    if (request.method !== 'POST') return new Response('Not found', { status: 404 });

    let platform = null;
    if (url.pathname === '/webhook') platform = 'tg';
    else if (url.pathname.startsWith('/webhook/bale/')) platform = 'bale';
    if (!platform) return new Response('Not found', { status: 404 });

    return handleWebhook(request, env, platform, url);
  },

  // Consumer: runs each queued update in its own invocation.
  async queue(batch, env) {
    for (const message of batch.messages) {
      // A job for an unconfigured platform is dropped, not retried forever.
      const job = message.body;
      const cursor = PLATFORMS[job?.platform];
      if (!cursor?.token || !env?.[cursor.token]) {
        message.ack();
        continue;
      }
      try {
        await processUpdate(env, message.body, { attempt: message.attempts });
        message.ack();
      } catch (e) {
        console.error('update failed', e);
        if (message.attempts < MAX_ATTEMPTS) {
          message.retry({ delaySeconds: 10 * message.attempts });
        } else {
          // Last delivery: tell the user once, best effort, then drop the update.
          try {
            const client = makeClient(cursor.api, env[cursor.token]);
            await client.sendText(
              job.chatId,
              'پردازش ناموفق بود (احتمالاً به‌خاطر محدودیت منابع؛ فایل/صفحهٔ کوچک‌تری امتحان کنید).'
            );
          } catch (notifyErr) {
            console.error('final failure notice failed', notifyErr);
          }
          message.ack();
        }
      }
    }
  },
};

async function handleWebhook(request, env, platform, url) {
  const cfg = PLATFORMS[platform];
  const secret = env?.[cfg.secret];
  if (!secret) return new Response('Unauthorized', { status: 401 });

  const authorized =
    platform === 'tg'
      ? safeEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', secret)
      : safeEqual(url.pathname, webhookPath('bale', secret));
  if (!authorized) return new Response('Unauthorized', { status: 401 });

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  const msg = update?.message;
  if (!msg?.text || !msg.chat) return new Response('OK');

  const text = msg.text.trim();
  if (!text.startsWith('/')) return new Response('OK');

  const job = {
    platform,
    updateId: typeof update.update_id === 'number' ? update.update_id : null,
    chatId: msg.chat.id,
    userId: msg.from?.id ?? null,
    text,
    selfHost: url.hostname,
  };
  try {
    if (!env?.UPDATES?.send) throw new Error('UPDATES queue is not bound');
    await env.UPDATES.send(job);
  } catch (e) {
    // 503 makes the platform redeliver the update later.
    console.error('enqueue failed', e);
    return new Response('Queue unavailable', { status: 503 });
  }
  return new Response('OK');
}

async function handleSetup(request, env) {
  const url = new URL(request.url);
  const platform = url.searchParams.get('platform');
  if (!platform || !Object.hasOwn(PLATFORMS, platform)) {
    return new Response('Missing/unknown platform', { status: 400 });
  }
  const cfg = PLATFORMS[platform];

  const secret = env?.[cfg.secret];
  const key = request.headers.get('X-Setup-Key') || '';
  if (!secret || !safeEqual(key, secret)) {
    return new Response('Unauthorized', { status: 401 });
  }

  const token = env?.[cfg.token];
  if (!token) {
    return new Response(`Missing secrets for ${platform}`, { status: 500 });
  }

  // The public URL comes from this request itself, so WORKER_URL does not need to be
  // configured before the first deploy (when its value does not exist yet).
  const configuredUrl = (env[cfg.url] || url.origin).replace(/\/+$/, '');
  const body = { url: configuredUrl + webhookPath(platform, secret) };
  // Bale's setWebhook takes only url; the secret travels in the path.
  if (platform === 'tg') body.secret_token = secret;

  const res = await fetch(`${cfg.api}/bot${token}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return new Response(await res.text(), {
    status: res.status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
