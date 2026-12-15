import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { handleTg, collectMessages, parsePage, htmlToText } from '../src/handlers/tg.js';
import { decodeHtml } from '../src/lib/util.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

// Saved t.me/s pages: newest (ids 41-60), then ?before=41 (21-40), then ?before=21 (1-20).
const PAGES = {
  'https://t.me/s/varzesh3': 'tg-latest.html',
  'https://t.me/s/varzesh3?before=41': 'tg-before-41.html',
  'https://t.me/s/varzesh3?before=21': 'tg-before-21.html',
};

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async (url) => {
    const file = PAGES[String(url)];
    if (!file) return new Response('not found', { status: 404 });
    return new Response(fixture(file), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const fakeClient = () => ({ sendText: vi.fn(async () => {}) });
const cmd = (count) => ({ name: 'tg', args: { channel: 'varzesh3', count } });
const sentText = (client) => client.sendText.mock.calls[0][1];
const calledUrls = () => fetchMock.mock.calls.map((c) => String(c[0]));

describe('/tg with saved fixtures', () => {
  it('returns the newest 5 messages, oldest first, from one page', async () => {
    const client = fakeClient();
    await handleTg(client, 1, cmd(5));
    expect(calledUrls()).toEqual(['https://t.me/s/varzesh3']);
    expect(sentText(client)).toContain(
      '1. message 56\n\n' +
        '2. link text\n\n' +
        '3. part one two\n\n' +
        '4. bold inner end & <b>\n\n' +
        '5. line one\nline two'
    );
  });

  it('paginates with ?before= to return 50 messages, oldest first', async () => {
    const { messages: out } = await collectMessages('varzesh3', 50);
    expect(out).toHaveLength(50);
    expect(out[0]).toBe('message 11');
    expect(out[49]).toBe('line one\nline two');
    expect(calledUrls()).toEqual([
      'https://t.me/s/varzesh3',
      'https://t.me/s/varzesh3?before=41',
      'https://t.me/s/varzesh3?before=21',
    ]);
  });

  it('keeps line breaks, nested markup and entities', async () => {
    const { messages: out } = await collectMessages('varzesh3', 5);
    expect(out).toEqual([
      'message 56',
      'link text',
      'part one two',
      'bold inner end & <b>',
      'line one\nline two',
    ]);
  });

  it('stops when Telegram ignores ?before and returns the same page', async () => {
    fetchMock.mockImplementation(async () => new Response(fixture('tg-latest.html')));
    const { messages: out } = await collectMessages('varzesh3', 50);
    expect(out).toHaveLength(20);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the earlier pages when a later page fails', async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).includes('before=')
        ? new Response('down', { status: 500 })
        : new Response(fixture('tg-latest.html'))
    );
    const client = fakeClient();
    await handleTg(client, 1, cmd(50));
    expect(sentText(client)).toContain('20. line one');
    expect(sentText(client)).not.toContain('21. ');
  });

  it('reports an HTTP error from the first page', async () => {
    fetchMock.mockResolvedValue(new Response('gone', { status: 404 }));
    const client = fakeClient();
    await handleTg(client, 1, cmd(5));
    expect(sentText(client)).toBe('خواندن کانال ناموفق: HTTP 404');
  });

  it('notes when fewer text messages exist than requested', async () => {
    fetchMock.mockImplementation(async () => new Response(fixture('tg-latest.html')));
    const client = fakeClient();
    await handleTg(client, 1, cmd(50));
    expect(sentText(client)).toContain('(فقط 20 پیام متنی پیدا شد');
  });

  it('trims oldest messages when the output would blow the subrequest budget', async () => {
    const long = 'x'.repeat(8000);
    const page = Array.from({ length: 20 }, (_, i) =>
      `<div data-post="c/${100 + i}"><div class="tgme_widget_message_text">${long}${i}</div></div>`
    ).join('');
    fetchMock.mockResolvedValue(new Response(page, { headers: { 'content-type': 'text/html' } }));
    const client = fakeClient();
    await handleTg(client, 1, cmd(20));
    const text = sentText(client);
    expect(text).toContain('(فقط ');
    // 8 page fetches (the same page repeats, pagination stops on page 2) plus at
    // most ~20 send chunks plus headroom must stay under the 50 free-plan cap.
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(8);
    expect(text.length).toBeLessThan(20 * 8000);
  });

  it('says so when the channel has no text messages', async () => {
    fetchMock.mockResolvedValue(new Response('<html></html>'));
    const client = fakeClient();
    await handleTg(client, 1, cmd(5));
    expect(sentText(client)).toContain('پیامی یافت نشد');
  });
});

describe('parsing helpers', () => {
  it('finds each message on the page with its id', () => {
    const posts = parsePage(fixture('tg-latest.html'));
    expect(posts).toHaveLength(20);
    expect(posts[0].id).toBe(41);
    expect(posts[19].id).toBe(60);
  });

  it('strips tags before decoding entities', () => {
    expect(htmlToText('<b>a</b>&lt;b&gt;')).toBe('a<b>');
  });

  it('turns line breaks into newlines', () => {
    expect(htmlToText('x<br>y<br/>z')).toBe('x\ny\nz');
  });

  it('decodes each entity once', () => {
    expect(decodeHtml('&amp;lt;')).toBe('&lt;');
    expect(decodeHtml('&#65;&#x42;')).toBe('AB');
  });
});
