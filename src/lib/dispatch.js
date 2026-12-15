import { handleDl } from '../handlers/dl.js';
import { handleHtml } from '../handlers/html.js';
import { handleTg } from '../handlers/tg.js';
import { handleGh } from '../handlers/gh.js';
import { makeClient } from './telegram.js';
import { PLATFORMS } from './platforms.js';
import { maxUploadBytesFor } from './net.js';
import { parseCommand } from './util.js';
import {
  MODES,
  getMode,
  setMode,
  isAdmin,
  isAllowed,
  checkRateLimit,
} from './access.js';

// A redelivered update (same platform + update_id) within this window is skipped.
const DEDUPE_TTL_SECONDS = 2 * 24 * 3600;

// Plain text, so no Markdown escaping is needed and both messengers render it alike.
const WELCOME = `🤖 به ربات دستیار خوش آمدید!

1️⃣ دانلود فایل از لینک مستقیم:
/dl https://example.com/file.zip

2️⃣ ذخیرهٔ HTML/CSS/JS صفحات یک سایت به‌صورت ZIP (تصاویر و لینک‌های داخلی ذخیره/بازنویسی نمی‌شوند):
/html https://example.com
🔹 تعیین تعداد صفحات (۱ تا ۱۰ صفحه):
/html https://example.com 5

3️⃣ خواندن پیام‌های آخر کانال تلگرام:
/tg varzesh3
🔹 تعیین تعداد پیام (۱ تا ۱۰۰ پیام):
/tg varzesh3 40

4️⃣ کلون ریپوی گیت‌هاب (فایل ZIP):
/gh owner/repo

برای دیدن شناسهٔ عددی خودتان دستور /id را بفرستید.`;

const MODE_FA = { private: 'خصوصی', public: 'عمومی' };
// Commands that do outbound work: they count against the public-mode rate limit
// and get a "processing" message first.
const RATE_LIMITED = new Set(['dl', 'html', 'tg', 'gh']);
const PROCESSING = 'در حال پردازش درخواست شما، لطفاً صبر کنید...';

// Runs one queued update. Redeliveries are skipped once a run has finished. A run
// that throws is not recorded, so the queue can retry it.
export async function processUpdate(env, job, opts = {}) {
  const key = job.updateId == null ? null : `upd:${job.platform}:${job.updateId}`;
  if (key && (await seen(env, key))) return;
  const attempt = opts.attempt ?? 1;
  // A run marker on a later attempt means the previous delivery died mid-command
  // (CPU/memory kill): never rerun it, or a file could be sent twice.
  if (attempt > 1 && key && (await seen(env, `run:${job.platform}:${job.updateId}`))) {
    await notifyDeadRun(env, job);
    await markSeen(env, key);
    return;
  }
  await handleJob(env, job, { attempt });
  if (key) await markSeen(env, key);
}

// Best-effort failure notice for a run that died before it could answer.
async function notifyDeadRun(env, job) {
  const cfg = PLATFORMS[job.platform];
  if (!cfg?.token || !env?.[cfg.token] || job.chatId == null) return;
  try {
    await makeClient(cfg.api, env[cfg.token]).sendText(
      job.chatId,
      'پردازش ناموفق بود (احتمالاً به‌خاطر محدودیت منابع؛ فایل/صفحهٔ کوچک‌تری امتحان کنید).'
    );
  } catch (e) {
    console.error('dead-run notice failed', e);
  }
}

// Deduplication is best effort: if KV is unbound or cannot be read or written, the
// update still runs.
async function seen(env, key) {
  if (!env?.BOT_KV) return false;
  try {
    return !!(await env.BOT_KV.get(key));
  } catch (e) {
    console.error('dedupe read failed', e);
    return false;
  }
}

async function markSeen(env, key) {
  await putQuiet(env, key, '1', { expirationTtl: DEDUPE_TTL_SECONDS });
}

// Best-effort KV write: an unavailable store must never block the update itself.
async function putQuiet(env, key, value, options) {
  if (!env?.BOT_KV) return;
  try {
    await env.BOT_KV.put(key, value, options);
  } catch (e) {
    console.error('kv write failed', e);
  }
}

// Best-effort reply. A failed send is logged, not rethrown: rethrowing would make the
// queue run the whole command again, and a file could be sent twice.
async function notify(client, chatId, text) {
  try {
    await client.sendText(chatId, text);
  } catch (e) {
    console.error('notify failed', e);
  }
}

async function handleJob(env, job, meta = {}) {
  const attempt = meta.attempt ?? 1;
  const { platform, chatId, userId, text } = job;
  const cfg = PLATFORMS[platform];
  if (!cfg?.token || !env?.[cfg.token]) return;
  const client = makeClient(cfg.api, env[cfg.token]);
  // Strip a group-chat suffix: /start@botname is /start.
  const word = text.split(/\s+/)[0].toLowerCase().split('@')[0];

  // /id answers everyone, in both modes.
  if (word === '/id') {
    return client.sendText(chatId, `شناسه شما: ${userId ?? 'نامشخص'}`);
  }

  // Private mode: unlisted users get no reply and trigger no outbound work.
  const mode = await getMode(env, platform);
  const admin = isAdmin(env, platform, userId);
  if (mode === 'private' && !isAllowed(env, platform, userId)) return;

  if (word === '/mode') {
    return handleModeCommand(client, chatId, env, platform, admin, text);
  }

  if (word === '/start') {
    return client.sendText(chatId, WELCOME);
  }

  const cmd = parseCommand(text);
  if (!cmd) {
    return client.sendText(
      chatId,
      'فرمت دستور درست نیست. راهنما:\n/dl <لینک>\n/html <آدرس> [تعداد صفحه 1-10]\n/tg <کانال> [تعداد پیام 1-100]\n/gh <owner/repo>'
    );
  }

  if (cmd.error) {
    const hint =
      cmd.name === 'tg'
        ? 'نام کانال معتبر نیست؛ مثال: /tg varzesh3'
        : 'فرمت ریپو درست نیست؛ مثال: /gh owner/repo';
    return client.sendText(chatId, hint);
  }

  if (mode === 'public' && !admin && RATE_LIMITED.has(cmd.name)) {
    const rl = await checkRateLimit(env, platform, String(userId ?? chatId));
    if (!rl.allowed) {
      return client.sendText(
        chatId,
        `محدودیت نرخ: در هر ساعت حداکثر ${rl.limit} درخواست مجاز است. لطفاً بعداً دوباره تلاش کنید.`
      );
    }
  }

  if (RATE_LIMITED.has(cmd.name)) {
    // Marker first: if this delivery dies mid-command, the next attempt sees it
    // and answers with the failure note instead of running the command again.
    if (job.updateId != null) {
      await putQuiet(env, `run:${platform}:${job.updateId}`, '1', { expirationTtl: 600 });
    }
    if (attempt === 1) await notify(client, chatId, PROCESSING);
  }

  // In public mode, /dl and /html refuse private and self-hosted targets.
  const opts = {
    guard: mode === 'public',
    selfHost: job.selfHost,
    maxBytes: maxUploadBytesFor(platform, env, cfg.maxUploadBytes),
  };

  try {
    switch (cmd.name) {
      case 'dl':
        await handleDl(client, chatId, cmd, opts);
        break;
      case 'html':
        await handleHtml(client, chatId, cmd, opts);
        break;
      case 'tg':
        await handleTg(client, chatId, cmd);
        break;
      case 'gh':
        await handleGh(client, chatId, cmd, opts);
        break;
      default:
        await client.sendText(chatId, 'دستور ناشناخته.');
    }
  } catch (e) {
    console.error('handler error', e);
    await notify(client, chatId, `خطا: ${e.message}`);
  }
}

async function handleModeCommand(client, chatId, env, platform, admin, text) {
  if (!admin) return client.sendText(chatId, 'این دستور فقط برای مدیران است.');

  const arg = text.split(/\s+/)[1]?.toLowerCase();
  if (!arg) {
    const mode = await getMode(env, platform);
    return client.sendText(
      chatId,
      `حالت فعلی: ${MODE_FA[mode]}\nبرای تغییر: /mode public یا /mode private`
    );
  }
  if (!MODES.includes(arg)) {
    return client.sendText(chatId, 'حالت نامعتبر است. از /mode public یا /mode private استفاده کنید.');
  }
  try {
    await setMode(env, platform, arg);
  } catch (e) {
    console.error('setMode failed', e);
    return client.sendText(chatId, 'ذخیره حالت ناموفق بود. لطفاً بعداً دوباره تلاش کنید.');
  }
  return client.sendText(chatId, `حالت به ${MODE_FA[arg]} تغییر کرد.`);
}
