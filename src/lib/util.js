export function parseCommand(text) {
  const m = text.match(/^\/(dl|html|tg|gh)\s+(.+)$/i);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const rest = m[2].trim();

  if (name === 'dl') return { name, args: { url: rest } };

  if (name === 'html') {
    const parts = rest.split(/\s+/);
    const depth = parts[1] ? clampInt(parts[1], 1, 10, 1) : 1;
    return { name, args: { url: parts[0], depth } };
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

export function decodeHtml(s) {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCodePoint(parseInt(h, 16))
    )
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function safeName(s, fallback = 'file') {
  const clean = s.replace(/[^\w.-]+/g, '_').replace(/_{2,}/g, '_');
  return clean || fallback;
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
