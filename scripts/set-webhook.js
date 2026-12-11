// تنظیم وب‌هوک روی ورکر (تلگرام یا بله)
// تلگرام: TG_BOT_TOKEN=... WORKER_URL=... TG_WEBHOOK_SECRET=... node scripts/set-webhook.js
// بله:    PLATFORM=bale BALE_BOT_TOKEN=... BALE_WORKER_URL=... BALE_WEBHOOK_SECRET=... node scripts/set-webhook.js

const platform = (process.env.PLATFORM || 'tg').toLowerCase();
const isBale = platform === 'bale';

const token = process.env[isBale ? 'BALE_BOT_TOKEN' : 'TG_BOT_TOKEN'];
const workerUrl = process.env[isBale ? 'BALE_WORKER_URL' : 'WORKER_URL'];
const secret = process.env[isBale ? 'BALE_WEBHOOK_SECRET' : 'TG_WEBHOOK_SECRET'];
const apiBase = isBale ? 'https://tapi.bale.ai' : 'https://api.telegram.org';

if (!token || !workerUrl || (isBale && !secret)) {
  console.error('مقادیر توکن و آدرس ورکر الزامی‌اند (برای بله، رمز وب‌هوک هم لازم است).');
  process.exit(1);
}

// Bale's setWebhook accepts only a url, so its secret is part of the path.
// Telegram gets the secret as secret_token and checks it against a header.
const path = isBale ? `/webhook/bale/${encodeURIComponent(secret)}` : '/webhook';
const body = { url: workerUrl.replace(/\/+$/, '') + path };
if (!isBale && secret) body.secret_token = secret;

const res = await fetch(`${apiBase}/bot${token}/setWebhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

console.log(await res.text());
