import { TELEGRAM_API, BALE_API } from './telegram.js';
import { MAX_UPLOAD_BYTES } from './net.js';

// Per-platform env names. Tokens and secrets are read from env at request time.
// maxUploadBytes caps one file for that platform's Bot API; Bale's official
// limit could not be confirmed, so it shares the Telegram default for now.
export const PLATFORMS = {
  tg: {
    secret: 'TG_WEBHOOK_SECRET',
    token: 'TG_BOT_TOKEN',
    url: 'WORKER_URL',
    api: TELEGRAM_API,
    maxUploadBytes: MAX_UPLOAD_BYTES,
  },
  bale: {
    secret: 'BALE_WEBHOOK_SECRET',
    token: 'BALE_BOT_TOKEN',
    url: 'BALE_WORKER_URL',
    api: BALE_API,
    maxUploadBytes: MAX_UPLOAD_BYTES,
  },
};

// Telegram: POST /webhook, checked against the X-Telegram-Bot-Api-Secret-Token header.
// Bale: POST /webhook/bale/<secret>. Bale's setWebhook accepts only a url (its docs
// define no secret-token header), so the secret is carried in the path.
export function webhookPath(platform, secret) {
  return platform === 'bale' ? `/webhook/bale/${encodeURIComponent(secret)}` : '/webhook';
}
