import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeClient, ApiError } from '../src/lib/telegram.js';
import { readLimited, TooLargeError, MAX_UPLOAD_BYTES } from '../src/lib/net.js';
import worker from '../src/index.js';
import { fakeQueue, deliverAll } from './helpers.js';

const API = 'https://api.example';
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('messenger API answers', () => {
  it('resolves when the API answers ok', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true, result: {} }));
    await expect(makeClient(API, 't').sendText(1, 'hi')).resolves.toBeUndefined();
  });

  it('throws with the description on an HTTP error', async () => {
    fetchMock.mockResolvedValue(json(400, { ok: false, description: 'chat not found' }));
    const err = await makeClient(API, 't').sendText(1, 'hi').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toContain('chat not found');
  });

  it('throws on ok: false even when the HTTP status is 200', async () => {
    fetchMock.mockResolvedValue(json(200, { ok: false, description: 'nope' }));
    await expect(makeClient(API, 't').sendText(1, 'hi')).rejects.toBeInstanceOf(ApiError);
  });

  it('throws on a non-JSON answer', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));
    await expect(makeClient(API, 't').sendText(1, 'hi')).rejects.toBeInstanceOf(ApiError);
  });

  it('throws when the network fails', async () => {
    fetchMock.mockRejectedValue(new Error('reset'));
    await expect(makeClient(API, 't').sendText(1, 'hi')).rejects.toBeInstanceOf(ApiError);
  });

  it('refuses an upload over the limit without calling the API', async () => {
    const client = makeClient(API, 't');
    await expect(
      client.sendDocumentBytes(1, { byteLength: MAX_UPLOAD_BYTES + 1 }, 'a.zip')
    ).rejects.toBeInstanceOf(TooLargeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('readLimited', () => {
  it('returns the whole body when it is within the limit', async () => {
    const out = await readLimited(new Response('hello'), 100);
    expect(new TextDecoder().decode(out)).toBe('hello');
  });

  it('refuses a declared Content-Length over the limit without reading', async () => {
    const res = new Response('x', { headers: { 'content-length': '999' } });
    await expect(readLimited(res, 10)).rejects.toBeInstanceOf(TooLargeError);
  });

  it('aborts a streamed body once it passes the limit', async () => {
    let pulled = 0;
    const stream = new ReadableStream({
      pull(controller) {
        pulled++;
        if (pulled > 10) controller.close();
        else controller.enqueue(new Uint8Array(100));
      },
    });
    await expect(readLimited(new Response(stream), 250)).rejects.toBeInstanceOf(TooLargeError);
    expect(pulled).toBeLessThan(10);
  });
});

describe('user-facing errors through the worker', () => {
  const SELF = 'helperbot.example.workers.dev';

  function runDl(downloadReply, documentReply) {
    const env = {
      TG_BOT_TOKEN: 'tg-token',
      TG_WEBHOOK_SECRET: 'tg-secret',
      ADMIN_TG_IDS: '42',
      BOT_KV: { get: async () => null, put: async () => {} },
      UPDATES: fakeQueue(),
    };
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/sendDocument')) return documentReply();
      if (u.includes('/sendMessage')) return json(200, { ok: true, result: {} });
      return downloadReply();
    });
    return worker
      .fetch(
        new Request(`https://${SELF}/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': 'tg-secret',
          },
          body: JSON.stringify({
            update_id: 500,
            message: {
              message_id: 1,
              chat: { id: 42 },
              from: { id: 42 },
              text: '/dl https://example.com/f.zip',
            },
          }),
        }),
        env
      )
      .then(() => deliverAll(worker, env));
  }

  const sentTexts = () =>
    fetchMock.mock.calls
      .filter((c) => String(c[0]).includes('/sendMessage'))
      .map((c) => JSON.parse(c[1].body).text);

  it('tells the user when a download is over 50 MB and sends no file', async () => {
    await runDl(
      () =>
        new Response('x', { status: 200, headers: { 'content-length': '60000000' } }),
      () => json(200, { ok: true, result: {} })
    );
    expect(sentTexts().join('\n')).toContain('بزرگ‌تر از ۵۰ مگابایت');
    const uploads = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/sendDocument'));
    expect(uploads).toHaveLength(0);
  });

  it('tells the user in Persian when the messenger rejects the upload', async () => {
    await runDl(
      () => new Response('data', { status: 200 }),
      () => json(400, { ok: false, description: 'Bad Request: file is too big' })
    );
    expect(sentTexts().join('\n')).toContain('ارسال فایل ناموفق بود');
  });
});

describe('sendText chunking', () => {
  // A high surrogate must be followed by a low one, and a low one preceded by a high one.
  function hasLoneSurrogate(s) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = s.charCodeAt(i + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
        i++;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        return true;
      }
    }
    return false;
  }

  const sentChunks = () =>
    fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).text);

  it('does not split an emoji at the chunk boundary', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json(200, { ok: true, result: {} })));
    const text = 'a'.repeat(3999) + '😀' + 'bbb';
    await makeClient(API, 't').sendText(1, text);
    const chunks = sentChunks();
    expect(chunks).toHaveLength(2);
    for (const chunk of chunks) expect(hasLoneSurrogate(chunk)).toBe(false);
    expect(chunks.join('')).toBe(text);
  });

  it('still splits long plain text into 4000-character chunks', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json(200, { ok: true, result: {} })));
    const text = 'a'.repeat(9000);
    await makeClient(API, 't').sendText(1, text);
    const chunks = sentChunks();
    expect(chunks.map((c) => c.length)).toEqual([4000, 4000, 1000]);
    expect(chunks.join('')).toBe(text);
  });
});
