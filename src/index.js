import { handleDl } from './handlers/dl.js';
import { handleHtml } from './handlers/html.js';
import { handleTg } from './handlers/tg.js';
import { handleGh } from './handlers/gh.js';
import { makeClient, TELEGRAM_API, BALE_API } from './lib/telegram.js';
import { parseCommand } from './lib/util.js';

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
    path: '/webhook',
  },
  bale: {
    secret: 'BALE_WEBHOOK_SECRET',
    token: 'BALE_BOT_TOKEN',
    url: 'BALE_WORKER_URL',
    api: BALE_API,
    path: '/webhook/bale',
  },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/setup' && request.method === 'GET') {
      return handleSetup(request, env);
    }

    const platform = Object.values(PLATFORMS).find(
      (p) => p.path === url.pathname && request.method === 'POST'
    );
    if (!platform) return new Response('Not found', { status: 404 });

    const secret = env[platform.secret];
    const token = env[platform.token];
    const headerSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (!secret || headerSecret !== secret) {
      return new Response('Unauthorized', { status: 401 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('Bad request', { status: 400 });
    }

    const msg = update.message;
    if (!msg || !msg.text) return new Response('OK');

    const text = msg.text.trim();
    if (!text.startsWith('/')) return new Response('OK');

    const chatId = msg.chat.id;
    const client = makeClient(platform.api, token);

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
  },
};

function cfgFor(env, platform) {
  const p = PLATFORMS[platform];
  if (!p) return null;
  return {
    secret: env[p.secret],
    token: env[p.token],
    workerUrl: env[p.url],
    api: p.api,
    path: p.path,
  };
}

async function handleSetup(request, env) {
  const url = new URL(request.url);
  const platform = url.searchParams.get('platform');
  const cfg = cfgFor(env, platform);
  if (!cfg) return new Response('Missing/unknown platform', { status: 400 });

  const key = request.headers.get('X-Setup-Key');
  if (!cfg.secret || key !== cfg.secret) {
    return new Response('Unauthorized', { status: 401 });
  }
  if (!cfg.token || !cfg.workerUrl) {
    return new Response(`Missing secrets for ${platform}`, { status: 500 });
  }

  const body = { url: cfg.workerUrl.replace(/\/+$/, '') + cfg.path };
  body.secret_token = cfg.secret;

  const res = await fetch(`${cfg.api}/bot${cfg.token}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return new Response(await res.text(), {
    status: res.status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
