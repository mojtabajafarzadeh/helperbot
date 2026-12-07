// تنظیم وب‌هوک روی ورکر (تلگرام یا بله)
// تلگرام: TG_BOT_TOKEN=... WORKER_URL=... TG_WEBHOOK_SECRET=... node scripts/set-webhook.js
// بله:    PLATFORM=bale BALE_BOT_TOKEN=... BALE_WORKER_URL=... BALE_WEBHOOK_SECRET=... node scripts/set-webhook.js

const platform = (process.env.PLATFORM || 'tg').toLowerCase();
const isBale = platform === 'bale';

const token = process.env[isBale ? 'BALE_BOT_TOKEN' : 'TG_BOT_TOKEN'];
const workerUrl = process.env[isBale ? 'BALE_WORKER_URL' : 'WORKER_URL'];
const secret = process.env[isBale ? 'BALE_WEBHOOK_SECRET' : 'TG_WEBHOOK_SECRET'];
const apiBase = isBale ? 'https://tapi.bale.ai' : 'https://api.telegram.org';
const path = isBale ? '/webhook/bale' : '/webhook';

if (!token || !workerUrl) {
  console.error('مقادیر توکن و آدرس ورکر الزامی‌اند.');
  process.exit(1);
}

const body = { url: workerUrl.replace(/\/+$/, '') + path };
if (secret) body.secret_token = secret;

const res = await fetch(`${apiBase}/bot${token}/setWebhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

console.log(await res.text());
