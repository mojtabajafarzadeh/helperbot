export function parseCommand(text) {
  // An optional @botname suffix is accepted, as group chats send /cmd@botname.
  const m = text.match(/^\/(dl|html|tg|gh)(?:@\w+)?\s+(.+)$/i);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const rest = m[2].trim();

  if (name === 'dl') return { name, args: { url: rest } };

  if (name === 'html') {
    const parts = rest.split(/\s+/);
    // The number is the maximum number of pages to save, not a crawl depth.
    const pages = parts[1] ? clampInt(parts[1], 1, 10, 1) : 1;
    return { name, args: { url: parts[0], pages } };
  }

  if (name === 'tg') {
    const parts = rest.split(/\s+/);
    const channel = parts[0].replace(/^@/, '').replace(/[^\w_]/g, '');
    const count = parts[1] ? clampInt(parts[1], 1, 100, 20) : 20;
    return { name, args: { channel, count } };
  }

  if (name === 'gh') {
    const repo = rest.split(/\s+/)[0];
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { name, error: true };
    return { name, args: { repo } };
  }

  return null;
}

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return def;
  return Math.min(Math.max(n, min), max);
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

// Single pass, so an encoded entity such as &amp;lt; comes out as the text &lt;
// and is not decoded a second time.
export function decodeHtml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const cp = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return all;
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? all;
  });
}

export function safeName(s, fallback = 'file') {
  // \p{L}/\p{N} keep non-ASCII letters (e.g. Persian) instead of turning them into '_'.
  const clean = s.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/_{2,}/g, '_');
  // A name made only of underscores and dots is no name at all.
  return /^[\p{L}\p{N}]/u.test(clean) ? clean : fallback;
}

export function bytesToMB(n) {
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}



// Constant-time string comparison for secrets (no early exit on the first mismatch).
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}
