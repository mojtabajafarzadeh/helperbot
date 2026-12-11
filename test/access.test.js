import { describe, it, expect } from 'vitest';
import {
  parseIdList,
  isAdmin,
  isAllowed,
  getMode,
  setMode,
  checkRateLimit,
} from '../src/lib/access.js';

function fakeKV(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async put(k, v) {
      store.set(k, String(v));
    },
  };
}

describe('ID lists', () => {
  it('parses comma-separated IDs, ignoring spaces and empty items', () => {
    expect([...parseIdList(' 1, 22 ,,333 ')]).toEqual(['1', '22', '333']);
  });

  it('checks admins and allowed users per platform', () => {
    const env = { ADMIN_TG_IDS: '1', ALLOWED_TG_IDS: '2', ADMIN_BALE_IDS: '3' };
    expect(isAdmin(env, 'tg', 1)).toBe(true);
    expect(isAllowed(env, 'tg', 1)).toBe(true);
    expect(isAdmin(env, 'tg', 2)).toBe(false);
    expect(isAllowed(env, 'tg', 2)).toBe(true);
    expect(isAllowed(env, 'bale', 2)).toBe(false);
    expect(isAdmin(env, 'bale', 3)).toBe(true);
  });

  it('never matches a missing user id', () => {
    expect(isAllowed({ ALLOWED_TG_IDS: '' }, 'tg', null)).toBe(false);
  });

  it('treats absent admin and allowed ID variables as empty lists', () => {
    expect(isAdmin({}, 'tg', 1)).toBe(false);
    expect(isAllowed({}, 'tg', 1)).toBe(false);
    expect(isAdmin(undefined, 'bale', 1)).toBe(false);
    expect(isAllowed(undefined, 'bale', 1)).toBe(false);
  });
});

describe('mode', () => {
  it('defaults to private when missing', async () => {
    expect(await getMode({ BOT_KV: fakeKV() }, 'tg')).toBe('private');
  });

  it('reads the stored mode per platform', async () => {
    const env = { BOT_KV: fakeKV({ 'mode:tg': 'public' }) };
    expect(await getMode(env, 'tg')).toBe('public');
    expect(await getMode(env, 'bale')).toBe('private');
  });

  it('treats an unknown stored value as private', async () => {
    expect(await getMode({ BOT_KV: fakeKV({ 'mode:tg': 'open' }) }, 'tg')).toBe('private');
  });

  it('treats an unreadable store as private', async () => {
    const env = {
      BOT_KV: {
        get: async () => {
          throw new Error('down');
        },
      },
    };
    expect(await getMode(env, 'tg')).toBe('private');
  });

  it('treats an unbound store as private', async () => {
    expect(await getMode({}, 'tg')).toBe('private');
  });

  it('writes the mode for one platform only', async () => {
    const env = { BOT_KV: fakeKV() };
    await setMode(env, 'bale', 'public');
    expect(env.BOT_KV.store.get('mode:bale')).toBe('public');
    expect(env.BOT_KV.store.has('mode:tg')).toBe(false);
    await expect(setMode(env, 'bale', 'open')).rejects.toThrow();
  });
});

describe('rate limit', () => {
  it('allows the limit per hour, then resets in the next hour', async () => {
    const env = { BOT_KV: fakeKV(), RATE_LIMIT_PER_HOUR: '2' };
    const t0 = Date.UTC(2026, 0, 1, 10, 5);
    expect((await checkRateLimit(env, 'tg', '9', t0)).allowed).toBe(true);
    expect((await checkRateLimit(env, 'tg', '9', t0)).allowed).toBe(true);
    const third = await checkRateLimit(env, 'tg', '9', t0);
    expect(third.allowed).toBe(false);
    expect(third.limit).toBe(2);
    expect((await checkRateLimit(env, 'tg', '9', t0 + 3600000)).allowed).toBe(true);
  });

  it('counts each user separately', async () => {
    const env = { BOT_KV: fakeKV(), RATE_LIMIT_PER_HOUR: '1' };
    expect((await checkRateLimit(env, 'tg', '1', 0)).allowed).toBe(true);
    expect((await checkRateLimit(env, 'tg', '1', 0)).allowed).toBe(false);
    expect((await checkRateLimit(env, 'tg', '2', 0)).allowed).toBe(true);
  });

  it('defaults to 10 requests per hour', async () => {
    const env = { BOT_KV: fakeKV() };
    for (let i = 0; i < 10; i++) {
      expect((await checkRateLimit(env, 'tg', '9', 0)).allowed).toBe(true);
    }
    expect((await checkRateLimit(env, 'tg', '9', 0)).allowed).toBe(false);
  });

  it('fails open when KV is not bound', async () => {
    await expect(checkRateLimit({}, 'tg', '9', 0)).resolves.toEqual({
      allowed: true,
      limit: 10,
    });
  });

  // A KV failure must degrade rate limiting, not kill the command.
  it('fails open when the counter cannot be read', async () => {
    const env = {
      RATE_LIMIT_PER_HOUR: '2',
      BOT_KV: {
        get: async () => {
          throw new Error('quota');
        },
        put: async () => {
          throw new Error('quota');
        },
      },
    };
    await expect(checkRateLimit(env, 'tg', '9', 0)).resolves.toEqual({
      allowed: true,
      limit: 2,
    });
  });

  it('fails open when the counter cannot be written', async () => {
    const env = {
      RATE_LIMIT_PER_HOUR: '2',
      BOT_KV: {
        // Under the limit, so the write is attempted and can fail.
        get: async () => '0',
        put: async () => {
          throw new Error('quota');
        },
      },
    };
    expect((await checkRateLimit(env, 'tg', '9', 0)).allowed).toBe(true);
  });
});
