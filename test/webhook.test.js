import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../src/index.js';
import { fakeQueue } from './helpers.js';

const BASE = 'https://helperbot.example.workers.dev';

const makeEnv = () => ({
  TG_BOT_TOKEN: 'tg-token',
  TG_WEBHOOK_SECRET: 'tg-secret',
  BALE_BOT_TOKEN: 'bale-token',
  BALE_WEBHOOK_SECRET: 'bale-secret',
  ADMIN_TG_IDS: '42',
  ADMIN_BALE_IDS: '42',
  BOT_KV: { get: async () => null, put: async () => {} },
  UPDATES: fakeQueue(),
});

const json = (body) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async () => json({ ok: true, result: {} }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function postUpdate(env, path, text, headers = {}) {
  return worker.fetch(
    new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        update_id: 1,
        message: { message_id: 1, chat: { id: 42 }, from: { id: 42 }, text },
      }),
    }),
    env
  );
}

describe('Telegram webhook', () => {
  it('is disabled without refusing the worker when Telegram secrets are absent', async () => {
    const res = await postUpdate({}, '/webhook', '/start', {
      'X-Telegram-Bot-Api-Secret-Token': 'anything',
    });
    expect(res.status).toBe(401);
  });

  it('accepts an update with the correct secret header and enqueues it', async () => {
    const env = makeEnv();
    const res = await postUpdate(env, '/webhook', '/start', {
      'X-Telegram-Bot-Api-Secret-Token': 'tg-secret',
    });
    expect(res.status).toBe(200);
    expect(env.UPDATES.sent).toHaveLength(1);
    expect(env.UPDATES.sent[0]).toMatchObject({ platform: 'tg', updateId: 1, chatId: 42, text: '/start' });
    // Nothing is sent to the messenger during the webhook itself.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an update without the secret header', async () => {
    const env = makeEnv();
    const res = await postUpdate(env, '/webhook', '/start');
    expect(res.status).toBe(401);
    expect(env.UPDATES.sent).toHaveLength(0);
  });
});

describe('Bale webhook', () => {
  it('accepts an update on the secret path with no header', async () => {
    const env = makeEnv();
    const res = await postUpdate(env, '/webhook/bale/bale-secret', '/start');
    expect(res.status).toBe(200);
    expect(env.UPDATES.sent[0]).toMatchObject({ platform: 'bale' });
  });

  it('rejects a wrong secret in the path', async () => {
    const env = makeEnv();
    const res = await postUpdate(env, '/webhook/bale/wrong-secret', '/start');
    expect(res.status).toBe(401);
    expect(env.UPDATES.sent).toHaveLength(0);
  });

  it('does not route the bare /webhook/bale path', async () => {
    const env = makeEnv();
    const res = await postUpdate(env, '/webhook/bale', '/start');
    expect(res.status).toBe(404);
    expect(env.UPDATES.sent).toHaveLength(0);
  });
});

describe('enqueueing', () => {
  it('ignores plain chat text without queueing it', async () => {
    const env = makeEnv();
    const res = await postUpdate(env, '/webhook/bale/bale-secret', 'hello');
    expect(res.status).toBe(200);
    expect(env.UPDATES.sent).toHaveLength(0);
  });

  it('returns 503 when the queue is unavailable, so the platform redelivers', async () => {
    const env = makeEnv();
    env.UPDATES = {
      send: async () => {
        throw new Error('queue down');
      },
    };
    const res = await postUpdate(env, '/webhook/bale/bale-secret', '/start');
    expect(res.status).toBe(503);
  });
});

describe('/setup', () => {
  it('registers Bale with the secret in the path and no secret_token', async () => {
    const res = await worker.fetch(
      new Request(`${BASE}/setup?platform=bale`, { headers: { 'X-Setup-Key': 'bale-secret' } }),
      makeEnv()
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://tapi.bale.ai/botbale-token/setWebhook');
    expect(JSON.parse(init.body)).toEqual({ url: `${BASE}/webhook/bale/bale-secret` });
  });

  it('registers Telegram with the secret token', async () => {
    await worker.fetch(
      new Request(`${BASE}/setup?platform=tg`, { headers: { 'X-Setup-Key': 'tg-secret' } }),
      makeEnv()
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bottg-token/setWebhook');
    expect(JSON.parse(init.body)).toEqual({ url: `${BASE}/webhook`, secret_token: 'tg-secret' });
  });

  it('derives the webhook URL from the setup request when no worker URL is configured', async () => {
    const env = makeEnv();
    delete env.WORKER_URL;
    delete env.BALE_WORKER_URL;
    const res = await worker.fetch(
      new Request('https://custom.example/setup?platform=tg', {
        headers: { 'X-Setup-Key': 'tg-secret' },
      }),
      env
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bottg-token/setWebhook');
    expect(JSON.parse(init.body)).toEqual({
      url: 'https://custom.example/webhook',
      secret_token: 'tg-secret',
    });
  });

  it('keeps /setup disabled when the platform has no webhook secret', async () => {
    const res = await worker.fetch(
      new Request(`${BASE}/setup?platform=tg`, { headers: { 'X-Setup-Key': 'anything' } }),
      {}
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a wrong setup key', async () => {
    const res = await worker.fetch(
      new Request(`${BASE}/setup?platform=bale`, { headers: { 'X-Setup-Key': 'nope' } }),
      makeEnv()
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
