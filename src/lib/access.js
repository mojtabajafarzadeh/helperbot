// Access control: who may use the bot, the switchable private/public mode, and the
// per-user hourly rate limit used in public mode. The mode lives in KV (BOT_KV),
// one key per platform, so an admin can switch it without redeploying.

export const MODES = ['private', 'public'];
const DEFAULT_MODE = 'private';
const DEFAULT_RATE_LIMIT = 10;
const HOUR_MS = 3600 * 1000;

const LIST_VARS = {
  tg: { admins: 'ADMIN_TG_IDS', allowed: 'ALLOWED_TG_IDS' },
  bale: { admins: 'ADMIN_BALE_IDS', allowed: 'ALLOWED_BALE_IDS' },
};

export function parseIdList(value) {
  return new Set(
    String(value ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export function isAdmin(env, platform, userId) {
  if (userId == null) return false;
  return parseIdList(env?.[LIST_VARS[platform].admins]).has(String(userId));
}

export function isAllowed(env, platform, userId) {
  if (userId == null) return false;
  if (isAdmin(env, platform, userId)) return true;
  return parseIdList(env?.[LIST_VARS[platform].allowed]).has(String(userId));
}

const modeKey = (platform) => `mode:${platform}`;

// A missing, unbound, unreadable or unknown value falls back to private.
export async function getMode(env, platform) {
  if (!env?.BOT_KV) return DEFAULT_MODE;
  try {
    const v = await env.BOT_KV.get(modeKey(platform));
    return MODES.includes(v) ? v : DEFAULT_MODE;
  } catch (e) {
    console.error('mode read failed', e);
    return DEFAULT_MODE;
  }
}

export async function setMode(env, platform, mode) {
  if (!MODES.includes(mode)) throw new Error('invalid mode');
  if (!env?.BOT_KV) throw new Error('BOT_KV is not bound');
  await env.BOT_KV.put(modeKey(platform), mode);
}

export function rateLimitPerHour(env) {
  const n = parseInt(env?.RATE_LIMIT_PER_HOUR, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_RATE_LIMIT;
}

// Fixed hourly window per user: at most `limit` counted requests per window.
// Each counted request writes one KV key (expires after the hour).
// Best effort like the other KV helpers: if the store is unavailable (for example the
// Free plan's daily write quota is spent), rate limiting is skipped rather than letting
// the update fail, so the user still gets a reply.
export async function checkRateLimit(env, platform, subject, now = Date.now()) {
  const limit = rateLimitPerHour(env);
  const windowStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const key = `rl:${platform}:${subject}:${windowStart}`;
  if (!env?.BOT_KV) return { allowed: true, limit };
  try {
    const used = parseInt((await env.BOT_KV.get(key)) || '0', 10) || 0;
    if (used >= limit) return { allowed: false, limit };
    await env.BOT_KV.put(key, String(used + 1), { expirationTtl: 3600 });
  } catch (e) {
    console.error('rate limit check failed', e);
  }
  return { allowed: true, limit };
}
