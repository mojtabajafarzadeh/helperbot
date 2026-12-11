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
