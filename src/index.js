import { handleDl } from './handlers/dl.js';
import { handleHtml } from './handlers/html.js';
import { handleTg } from './handlers/tg.js';
import { handleGh } from './handlers/gh.js';
import { makeClient, TELEGRAM_API, BALE_API } from './lib/telegram.js';
import { parseCommand, safeEqual } from './lib/util.js';

const WELCOME = `🤖 *به ربات دستیار خوش آمدید!

1️⃣ دانلود فایل از لینک مستقیم:
/dl https://example.com/file.zip

2️⃣ میرور آفلاین وب‌سایت (مشابه wget به صورت ZIP):
/html https://example.com
🔹 تعیین تعداد صفحات خزش (۱ تا ۱۰ صفحه):
/html https://example.com 5

3️⃣ خواندن پیام‌های آخر کانال تلگرام:
/tg varzesh3
🔹 تعیین تعداد پیام (۱ تا ۱۰۰ پیام):
/tg varzesh3 40

4️⃣ کلون ریپوی گیت‌هاب (فایل ZIP):*
/gh owner/repo`;

const PLATFORMS = {
  tg: {
    secret: 'TG_WEBHOOK_SECRET',
    token: 'TG_BOT_TOKEN',
    url: 'WORKER_URL',
    api: TELEGRAM_API,
  },
  bale: {
    secret: 'BALE_WEBHOOK_SECRET',
    token: 'BALE_BOT_TOKEN',
    url: 'BALE_WORKER_URL',
    api: BALE_API,
  },
};

// Telegram: POST /webhook, checked against the X-Telegram-Bot-Api-Secret-Token header.
// Bale: POST /webhook/bale/<secret>. Bale's setWebhook accepts only a url (its docs
// define no secret-token header), so the secret is carried in the path.
function webhookPath(platform, secret) {
  return platform === 'bale' ? `/webhook/bale/${encodeURIComponent(secret)}` : '/webhook';
}

export default {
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
};

async function handleWebhook(request, env, platform, url) {
  const cfg = PLATFORMS[platform];
  const secret = env[cfg.secret];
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
  if (!msg || !msg.text) return new Response('OK');

  const text = msg.text.trim();
  if (!text.startsWith('/')) return new Response('OK');

  const chatId = msg.chat.id;
  const client = makeClient(cfg.api, env[cfg.token]);

  const lower = text.toLowerCase();
  if (lower === '/start' || lower.startsWith('/start ')) {
    await client.sendText(chatId, WELCOME, 'Markdown');
    return new Response('OK');
  }

  const cmd = parseCommand(text);

  if (!cmd) {
    await client.sendText(
      chatId,
      'فرمت دستور درست نیست. راهنما:\n/dl <لینک>\n/html <آدرس> [تعداد صفحه 1-10]\n/tg <کانال> [تعداد پیام 1-100]\n/gh <owner/repo>'
    );
    return new Response('OK');
  }

  try {
    switch (cmd.name) {
      case 'dl':
        await handleDl(client, chatId, cmd);
        break;
      case 'html':
        await handleHtml(client, chatId, cmd);
        break;
      case 'tg':
        await handleTg(client, chatId, cmd);
        break;
      case 'gh':
        await handleGh(client, chatId, cmd);
        break;
      default:
        await client.sendText(chatId, 'دستور ناشناخته.');
    }
  } catch (e) {
    console.error('handler error', e);
    await client.sendText(chatId, `خطا: ${e.message}`);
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

  const secret = env[cfg.secret];
  const key = request.headers.get('X-Setup-Key') || '';
  if (!secret || !safeEqual(key, secret)) {
    return new Response('Unauthorized', { status: 401 });
  }

  const workerUrl = env[cfg.url];
  const token = env[cfg.token];
  if (!token || !workerUrl) {
    return new Response(`Missing secrets for ${platform}`, { status: 500 });
  }

  const body = { url: workerUrl.replace(/\/+$/, '') + webhookPath(platform, secret) };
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
