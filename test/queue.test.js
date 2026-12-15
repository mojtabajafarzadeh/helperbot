import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../src/index.js';
import { fakeQueue, deliverAll } from './helpers.js';

const SELF = 'helperbot.example.workers.dev';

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

const makeEnv = (extra = {}) => ({
  TG_BOT_TOKEN: 'tg-token',
  TG_WEBHOOK_SECRET: 'tg-secret',
  ADMIN_TG_IDS: '42',
  BOT_KV: fakeKV(),
  UPDATES: fakeQueue(),
  ...extra,
});

const job = (updateId, text = '/dl https://example.com/f.zip') => ({
  platform: 'tg',
  updateId,
  chatId: 100,
  userId: 42,
  text,
  selfHost: SELF,
});

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async (url) => {
    if (String(url).includes('api.telegram.org')) {
      return new Response(JSON.stringify({ ok: true, result: {} }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('file-bytes', { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const callsTo = (fragment) => fetchMock.mock.calls.filter((c) => String(c[0]).includes(fragment));

describe('queued processing', () => {
  it('sends a Persian processing message before a download', async () => {
    const env = makeEnv();
    env.UPDATES.sent.push(job(1));
    await deliverAll(worker, env);
    const texts = callsTo('/sendMessage').map((c) => JSON.parse(c[1].body).text);
    expect(texts[0]).toContain('در حال پردازش');
    expect(callsTo('/sendDocument')).toHaveLength(1);
  });

  it('does not send a redelivered update twice', async () => {
    const env = makeEnv();
    env.UPDATES.sent.push(job(7), job(7));
    await deliverAll(worker, env);
    expect(callsTo('/sendDocument')).toHaveLength(1);
  });

  it('skips an update already recorded from an earlier run', async () => {
    const env = makeEnv({ BOT_KV: fakeKV({ 'upd:tg:9': '1' }) });
    env.UPDATES.sent.push(job(9));
    await deliverAll(worker, env);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('runs an update without an update_id, with no deduplication', async () => {
    const env = makeEnv();
    env.UPDATES.sent.push(job(null), job(null));
    await deliverAll(worker, env);
    expect(callsTo('/sendDocument')).toHaveLength(2);
  });

  // handleJob catches a failing command and answers it (best effort), so the run counts
  // as finished: the queue must not execute the command a second time.
  it('acks a failed command after replying instead of running it again', async () => {
    const env = makeEnv();
    fetchMock.mockRejectedValue(new Error('network down'));

    const msg = { body: job(3), attempts: 1, ack: vi.fn(), retry: vi.fn() };
    await worker.queue({ messages: [msg] }, env);
    expect(msg.ack).toHaveBeenCalled();
    expect(msg.retry).not.toHaveBeenCalled();
  });

  // /id answers outside handleJob's try/catch, so a failed send lets the error escape
  // processUpdate - that is the path where the queue retry policy still applies.
  it('retries a run that throws, then gives up at the attempt limit', async () => {
    const env = makeEnv();
    fetchMock.mockRejectedValue(new Error('network down'));

    const first = { body: job(4, '/id'), attempts: 1, ack: vi.fn(), retry: vi.fn() };
    await worker.queue({ messages: [first] }, env);
    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: 10 });
    expect(first.ack).not.toHaveBeenCalled();

    const last = { body: job(5, '/id'), attempts: 3, ack: vi.fn(), retry: vi.fn() };
    await worker.queue({ messages: [last] }, env);
    expect(last.ack).toHaveBeenCalled();
    expect(last.retry).not.toHaveBeenCalled();
  });

  it('still runs an update when the dedupe store cannot be read', async () => {
    const env = makeEnv({
      BOT_KV: {
        get: async () => {
          throw new Error('kv down');
        },
        put: async () => {
          throw new Error('kv down');
        },
      },
    });
    env.UPDATES.sent.push(job(12));
    const [msg] = await deliverAll(worker, env);
    expect(msg.ack).toHaveBeenCalled();
    expect(callsTo('/sendDocument')).toHaveLength(1);
  });

  it('records a run only after it finishes', async () => {
    const env = makeEnv();
    env.UPDATES.sent.push(job(11));
    await deliverAll(worker, env);
    expect(env.BOT_KV.store.get('upd:tg:11')).toBe('1');
  });

  it('writes a run marker before a rate-limited command', async () => {
    const env = makeEnv();
    env.UPDATES.sent.push(job(21));
    await deliverAll(worker, env);
    expect(env.BOT_KV.store.get('run:tg:21')).toBe('1');
  });

  it('does not announce processing again on a later attempt', async () => {
    const env = makeEnv();
    const msg = {
      body: job(22),
      attempts: 2,
      ack: vi.fn(),
      retry: vi.fn(),
    };
    await worker.queue({ messages: [msg] }, env);
    const texts = callsTo('/sendMessage').map((c) => JSON.parse(c[1].body).text);
    expect(texts.some((t) => t.includes('در حال پردازش'))).toBe(false);
    expect(callsTo('/sendDocument')).toHaveLength(1);
  });

  it('answers with a failure message instead of rerunning when a run marker exists', async () => {
    const env = makeEnv({ BOT_KV: fakeKV({ 'run:tg:23': '1' }) });
    const msg = {
      body: job(23),
      attempts: 2,
      ack: vi.fn(),
      retry: vi.fn(),
    };
    await worker.queue({ messages: [msg] }, env);
    expect(msg.ack).toHaveBeenCalled();
    expect(msg.retry).not.toHaveBeenCalled();
    expect(callsTo('/sendDocument')).toHaveLength(0);
    const texts = callsTo('/sendMessage').map((c) => JSON.parse(c[1].body).text);
    expect(texts.join('\n')).toContain('پردازش ناموفق بود');
    expect(env.BOT_KV.store.get('upd:tg:23')).toBe('1');
  });

  it('still runs the command when KV is unavailable', async () => {
    const env = makeEnv({
      BOT_KV: {
        get: async () => {
          throw new Error('kv down');
        },
        put: async () => {
          throw new Error('kv down');
        },
      },
    });
    env.UPDATES.sent.push(job(24));
    await deliverAll(worker, env);
    expect(callsTo('/sendDocument')).toHaveLength(1);
  });

  it('tells the user in Persian when the last attempt throws', async () => {
    const env = makeEnv();
    let first = true;
    fetchMock.mockImplementation(async (url) => {
      if (String(url).includes('api.telegram.org')) {
        if (first) {
          first = false;
          throw new Error('network down');
        }
        return new Response(JSON.stringify({ ok: true, result: {} }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('file-bytes', { status: 200 });
    });
    const msg = { body: job(25, '/id'), attempts: 3, ack: vi.fn(), retry: vi.fn() };
    await worker.queue({ messages: [msg] }, env);
    expect(msg.ack).toHaveBeenCalled();
    const texts = callsTo('/sendMessage').map((c) => JSON.parse(c[1].body).text);
    expect(texts.join('\n')).toContain('پردازش ناموفق بود');
  });
});
