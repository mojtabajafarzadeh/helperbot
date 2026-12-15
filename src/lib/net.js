// Outbound fetch helpers for /dl and /html. Redirects are followed by hand so every hop
// is checked, private and self-hosted targets can be refused (public mode), and a
// per-request subrequest budget can be enforced: Workers count each fetch, redirects
// included, against the plan's subrequest limit.

export class UnsafeTargetError extends Error {}
export class BudgetError extends Error {}

const normHost = (h) =>
  String(h).toLowerCase().replace(/\.$/, '').replace(/^\[(.*)\]$/, '$1');

export function isBlockedHost(hostname, selfHost) {
  const h = normHost(hostname);
  if (selfHost && h === normHost(selfHost)) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  // Only 2000::/3 is global unicast; loopback, unique-local, link-local and
  // mapped addresses all start with something else.
  if (h.includes(':')) return !/^[23]/.test(h);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return isBlockedIPv4(h);
  return false;
}

function isBlockedIPv4(ip) {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local (cloud metadata)
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

// Fetches `input` following redirects manually. With guard, every hop must pass
// isBlockedHost. Each network request takes one unit from `budget` when given.
export async function fetchChecked(input, opts = {}) {
  const { guard = false, selfHost = '', maxRedirects = 5, budget = null } = opts;
  let current = new URL(input);
  for (let hop = 0; ; hop++) {
    if (!['http:', 'https:'].includes(current.protocol)) {
      throw new UnsafeTargetError('فقط لینک http/https مجاز است.');
    }
    if (guard && isBlockedHost(current.hostname, selfHost)) {
      throw new UnsafeTargetError('دسترسی به این آدرس در حالت عمومی مجاز نیست.');
    }
    if (budget) budget.take();

    const res = await fetch(current.toString(), { redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      try {
        await res.body?.cancel();
      } catch {
        /* body already consumed or closed */
      }
      if (hop >= maxRedirects) throw new Error('تعداد تغییر مسیر (redirect) بیش از حد است.');
      current = new URL(location, current);
      continue;
    }
    return { res, url: current };
  }
}

export function makeBudget(max) {
  let used = 0;
  return {
    take() {
      if (used >= max) throw new BudgetError('به سقف تعداد درخواست‌های مجاز رسیدیم.');
      used++;
    },
    get used() {
      return used;
    },
  };
}


// Largest file the bot will download or upload (Bot API document limit).
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

// Effective upload cap for one platform: MAX_FILE_MB (a positive integer, plain
// env var) overrides the default, and the per-platform Bot API limit caps it
// from above. Invalid values fall back to the default instead of blocking.
export function maxUploadBytesFor(platform, env = {}, platformCap = MAX_UPLOAD_BYTES) {
  const raw = env?.MAX_FILE_MB;
  let bytes = MAX_UPLOAD_BYTES;
  if (raw != null && String(raw).trim() !== '') {
    const mb = Number(String(raw).trim());
    if (Number.isInteger(mb) && mb > 0) bytes = mb * 1024 * 1024;
  }
  return Math.min(bytes, platformCap);
}

export class TooLargeError extends Error {
  constructor(message = 'فایل بزرگ‌تر از ۵۰ مگابایت است و ارسال نمی‌شود.') {
    super(message);
  }
}

// Reads a response body as chunks, aborting once it passes max bytes. Content-Length
// is checked first, but it can be missing or wrong, so the bytes are also counted as
// they arrive. The chunks are returned unjoined, so the file is not copied here.
export async function readLimitedParts(res, max = MAX_UPLOAD_BYTES) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel();
    throw new TooLargeError();
  }
  if (!res.body) return [];

  const reader = res.body.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new TooLargeError();
    }
    parts.push(value);
  }
  return parts;
}

export function partsSize(parts) {
  return parts.reduce((n, p) => n + p.byteLength, 0);
}

// Same limits as readLimitedParts, joined into one array (for small bodies such as pages).
export async function readLimited(res, max = MAX_UPLOAD_BYTES) {
  const parts = await readLimitedParts(res, max);
  const out = new Uint8Array(partsSize(parts));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}
