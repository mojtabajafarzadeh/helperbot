import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../src/index.js';
import { processUpdate } from '../src/lib/dispatch.js';
import { fakeQueue, deliverAll, nextUpdateId } from './helpers.js';

const BASE = 'https://helperbot.example.workers.dev';
const ADMIN = 1;
const USER = 2;
const STRANGER = 3;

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

function makeEnv(extra = {}) {
  return {
    TG_BOT_TOKEN: 'tg-token',
    TG_WEBHOOK_SECRET: 'tg-secret',
    WORKER_URL: BASE,
    ADMIN_TG_IDS: String(ADMIN),
    ALLOWED_TG_IDS: String(USER),
    BOT_KV: fakeKV(),
    UPDATES: fakeQueue(),
    RATE_LIMIT_PER_HOUR: '10',
    ...extra,
  };
}

const jsonRes = (body) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async (url) => {
    if (String(url).includes('api.telegram.org')) return jsonRes({ ok: true, result: {} });
    return new Response('file-bytes', { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// URLs fetched from outside the Telegram API (downloads, redirects).
const downloads = () =>
  fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => !u.includes('api.telegram.org'));
// Texts the bot sent back.
const replies = () =>
  fetchMock.mock.calls
    .filter((c) => String(c[0]).includes('/sendMessage'))
    .map((c) => JSON.parse(c[1].body).text);

async function send(env, text, userId = STRANGER) {
  const res = await worker.fetch(
    new Request(`${BASE}/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'tg-secret',
      },
      body: JSON.stringify({
        update_id: nextUpdateId(),
        message: { message_id: 1, chat: { id: 100 }, from: { id: userId }, text },
      }),
    }),
    env
  );
  await deliverAll(worker, env);
  return res;
}

describe('private mode (default)', () => {
  it('sends an unlisted user no reply and makes no outbound fetch', async () => {
    const res = await send(makeEnv(), '/dl https://example.com/f.zip');
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still answers /id for an unlisted user', async () => {
    await send(makeEnv(), '/id', STRANGER);
    expect(replies()[0]).toContain('3');
  });

  it('serves an allowed user', async () => {
    await send(makeEnv(), '/dl https://example.com/f.zip', USER);
    expect(downloads()).toContain('https://example.com/f.zip');
  });

  it('stays private when the stored mode cannot be read', async () => {
    const env = makeEnv({
      BOT_KV: {
        get: async () => {
          throw new Error('down');
        },
        put: async () => {},
      },
    });
    await send(env, '/dl https://example.com/f.zip');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('switching the mode', () => {
  it('shows the current mode to an admin', async () => {
    await send(makeEnv(), '/mode', ADMIN);
    expect(replies()[0]).toContain('خصوصی');
  });

  it('refuses /mode from an allowed non-admin and leaves the mode alone', async () => {
    const env = makeEnv();
    await send(env, '/mode public', USER);
    expect(replies()[0]).toContain('فقط برای مدیران');
    expect(env.BOT_KV.store.has('mode:tg')).toBe(false);
  });

  it('lets an admin switch to public, and the change applies at once', async () => {
    const env = makeEnv();
    await send(env, '/mode public', ADMIN);
    expect(env.BOT_KV.store.get('mode:tg')).toBe('public');
    await send(env, '/dl https://example.com/f.zip', STRANGER);
    expect(downloads()).toContain('https://example.com/f.zip');
  });

  it('rejects an unknown mode name', async () => {
    const env = makeEnv();
    await send(env, '/mode open', ADMIN);
    expect(env.BOT_KV.store.has('mode:tg')).toBe(false);
    expect(replies()[0]).toContain('/mode');
  });
});

describe('public mode', () => {
  const publicEnv = (extra = {}) => {
    const env = makeEnv(extra);
    env.BOT_KV.store.set('mode:tg', 'public');
    return env;
  };

  it('rate-limits a user after the hourly allowance, with a Persian message', async () => {
    const env = publicEnv({ RATE_LIMIT_PER_HOUR: '2' });
    await send(env, '/dl https://example.com/a.zip', STRANGER);
    await send(env, '/dl https://example.com/b.zip', STRANGER);
    await send(env, '/dl https://example.com/c.zip', STRANGER);
    expect(downloads()).toEqual(['https://example.com/a.zip', 'https://example.com/b.zip']);
    expect(replies().at(-1)).toContain('محدودیت نرخ');
  });

  it('exempts admins from the rate limit', async () => {
    const env = publicEnv({ RATE_LIMIT_PER_HOUR: '1' });
    for (const n of ['a', 'b', 'c']) {
      await send(env, `/dl https://example.com/${n}.zip`, ADMIN);
    }
    expect(downloads()).toHaveLength(3);
  });

  it('does not rate-limit /id', async () => {
    const env = publicEnv({ RATE_LIMIT_PER_HOUR: '0' });
    await send(env, '/id', STRANGER);
    expect(replies()[0]).toContain('3');
  });

  it('blocks a direct request to localhost', async () => {
    await send(publicEnv(), '/dl http://127.0.0.1/secret.zip');
    expect(downloads()).toEqual([]);
    expect(replies().at(-1)).toContain('مجاز نیست');
  });

  it('blocks a redirect from a public site into a private address', async () => {
    // Route by URL: the processing message goes to api.telegram.org, the download to
    // example.com, so the redirect applies only to the download.
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('example.com')) {
        return new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } });
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    await send(publicEnv(), '/dl https://example.com/f.zip');
    expect(downloads()).toEqual(['https://example.com/f.zip']);
    expect(replies().at(-1)).toContain('مجاز نیست');
  });

  // The rate-limit store is best effort: a KV failure must not drop the whole command.
  it('still runs a command when the rate-limit store fails', async () => {
    const store = new Map([['mode:tg', 'public']]);
    const env = makeEnv({
      RATE_LIMIT_PER_HOUR: '5',
      BOT_KV: {
        store,
        async get(k) {
          if (String(k).startsWith('rl:')) throw new Error('kv down');
          return store.has(k) ? store.get(k) : null;
        },
        async put(k, v) {
          if (String(k).startsWith('rl:')) throw new Error('kv down');
          store.set(k, String(v));
        },
      },
    });
    const job = {
      platform: 'tg',
      updateId: 900,
      chatId: 100,
      userId: STRANGER,
      text: '/dl https://example.com/a.zip',
      selfHost: 'helperbot.example.workers.dev',
    };
    await expect(processUpdate(env, job)).resolves.toBeUndefined();
    expect(downloads()).toContain('https://example.com/a.zip');
    expect(replies()[0]).toContain('در حال پردازش');
    expect(replies().some((t) => t.startsWith('خطا'))).toBe(false);
  });
});

