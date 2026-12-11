import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import worker from '../src/index.js';

const BASE = 'https://helperbot.example.workers.dev';
const env = {
  TG_BOT_TOKEN: 'tg-token',
  TG_WEBHOOK_SECRET: 'tg-secret',
  WORKER_URL: BASE,
  BALE_BOT_TOKEN: 'bale-token',
  BALE_WEBHOOK_SECRET: 'bale-secret',
  BALE_WORKER_URL: BASE,
  // The test sender (user 42) is listed so private mode lets /start through.
  ADMIN_TG_IDS: '42',
  ADMIN_BALE_IDS: '42',
  BOT_KV: { get: async () => null, put: async () => {} },
};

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

function postUpdate(path, text, headers = {}) {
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
  it('accepts an update with the correct secret header', async () => {
    const res = await postUpdate('/webhook', '/start', {
      'X-Telegram-Bot-Api-Secret-Token': 'tg-secret',
    });
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toContain('api.telegram.org/bottg-token/sendMessage');
  });

  it('rejects an update without the secret header', async () => {
    const res = await postUpdate('/webhook', '/start');
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Bale webhook', () => {
  it('accepts an update on the secret path with no header', async () => {
    const res = await postUpdate('/webhook/bale/bale-secret', '/start');
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe('https://tapi.bale.ai/botbale-token/sendMessage');
  });

  it('rejects a wrong secret in the path', async () => {
    const res = await postUpdate('/webhook/bale/wrong-secret', '/start');
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not route the bare /webhook/bale path', async () => {
    const res = await postUpdate('/webhook/bale', '/start');
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('/setup', () => {
  it('registers Bale with the secret in the path and no secret_token', async () => {
    const res = await worker.fetch(
      new Request(`${BASE}/setup?platform=bale`, { headers: { 'X-Setup-Key': 'bale-secret' } }),
      env
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://tapi.bale.ai/botbale-token/setWebhook');
    expect(JSON.parse(init.body)).toEqual({ url: `${BASE}/webhook/bale/bale-secret` });
  });

  it('registers Telegram with the secret token', async () => {
    await worker.fetch(
      new Request(`${BASE}/setup?platform=tg`, { headers: { 'X-Setup-Key': 'tg-secret' } }),
      env
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bottg-token/setWebhook');
    expect(JSON.parse(init.body)).toEqual({ url: `${BASE}/webhook`, secret_token: 'tg-secret' });
  });

  it('rejects a wrong setup key', async () => {
    const res = await worker.fetch(
      new Request(`${BASE}/setup?platform=bale`, { headers: { 'X-Setup-Key': 'nope' } }),
      env
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
