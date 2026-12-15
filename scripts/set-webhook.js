// تنظیم وب‌هوک روی ورکر (تلگرام یا بله)
// تلگرام: TG_BOT_TOKEN=... WORKER_URL=... TG_WEBHOOK_SECRET=... node scripts/set-webhook.js
// بله:    PLATFORM=bale BALE_BOT_TOKEN=... BALE_WORKER_URL=... BALE_WEBHOOK_SECRET=... node scripts/set-webhook.js

const platform = (process.env.PLATFORM || 'tg').toLowerCase();
const isBale = platform === 'bale';

const token = process.env[isBale ? 'BALE_BOT_TOKEN' : 'TG_BOT_TOKEN'];
const workerUrl = process.env[isBale ? 'BALE_WORKER_URL' : 'WORKER_URL'];
const secret = process.env[isBale ? 'BALE_WEBHOOK_SECRET' : 'TG_WEBHOOK_SECRET'];
const apiBase = isBale ? 'https://tapi.bale.ai' : 'https://api.telegram.org';

const secretName = isBale ? 'BALE_WEBHOOK_SECRET' : 'TG_WEBHOOK_SECRET';
const tokenName = isBale ? 'BALE_BOT_TOKEN' : 'TG_BOT_TOKEN';
const urlName = isBale ? 'BALE_WORKER_URL' : 'WORKER_URL';
if (!secret) {
  // The Worker rejects every webhook with 401 when its secret is unset, so
  // registering without one would leave a silently dead bot.
  console.error(`متغیر ${secretName} الزامی است؛ آن را در ورکر و همین دستور تنظیم کنید.`);
  process.exit(1);
}
if (!token || !workerUrl) {
  console.error(`متغیرهای ${tokenName} و ${urlName} الزامی‌اند.`);
  process.exit(1);
}

// Bale's setWebhook accepts only a url, so its secret is part of the path.
// Telegram gets the secret as secret_token and checks it against a header.
const path = isBale ? `/webhook/bale/${encodeURIComponent(secret)}` : '/webhook';
const body = { url: workerUrl.replace(/\/+$/, '') + path };
if (!isBale) body.secret_token = secret;

const res = await fetch(`${apiBase}/bot${token}/setWebhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const text = await res.text();
console.log(text);
let data;
try {
  data = JSON.parse(text);
} catch {
  data = null;
}
if (!data || data.ok !== true) {
  console.error('ثبت وب‌هوک ناموفق بود؛ پاسخ بالا را بررسی کنید.');
  process.exit(1);
}
