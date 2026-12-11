import { TELEGRAM_API, BALE_API } from './telegram.js';

// Per-platform env names. Tokens and secrets are read from env at request time.
export const PLATFORMS = {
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
export function webhookPath(platform, secret) {
  return platform === 'bale' ? `/webhook/bale/${encodeURIComponent(secret)}` : '/webhook';
}
