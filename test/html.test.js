import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { handleHtml } from '../src/handlers/html.js';
import { parseCommand } from '../src/lib/util.js';

const BASE = 'https://site.example';

// A small site: the home page links to five pages.
const PAGES = {
  [`${BASE}/`]: `<a href="/a">a</a><a href="/b">b</a><a href="/c">c</a><a href="/d">d</a><a href="/e">e</a>`,
  [`${BASE}/a`]: 'A',
  [`${BASE}/b`]: 'B',
  [`${BASE}/c`]: 'C',
  [`${BASE}/d`]: 'D',
  [`${BASE}/e`]: 'E',
};

const html = (body) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async (url) => {
    const u = String(url);
    if (u in PAGES) return html(PAGES[u]);
    return new Response('nope', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const fakeClient = () => ({
  sendText: vi.fn(async () => {}),
  sendDocumentBytes: vi.fn(async () => {}),
});

describe('/html page limit', () => {
  it('reads the number as a page count, not a depth', () => {
    expect(parseCommand(`/html ${BASE} 3`).args.pages).toBe(3);
    expect(parseCommand(`/html ${BASE}`).args.pages).toBe(1);
    expect(parseCommand(`/html ${BASE} 99`).args.pages).toBe(10);
  });

  it('zips at most 3 pages for /html <url> 3', async () => {
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 3 } }, {});
    const [, zip] = client.sendDocumentBytes.mock.calls[0];
    expect(Object.keys(unzipSync(zip))).toHaveLength(3);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('3 از 3');
  });

  it('saves only the home page when no count is given', async () => {
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 1 } }, {});
    const [, zip] = client.sendDocumentBytes.mock.calls[0];
    expect(Object.keys(unzipSync(zip))).toHaveLength(1);
  });
});

describe('/html fetch budget', () => {
  it('stops at the fetch cap even when many links keep failing', async () => {
    const many = {};
    for (let i = 0; i < 100; i++) many[`${BASE}/p${i}`] = '';
    const home = Object.keys(many)
      .map((u) => `<a href="${u.slice(BASE.length)}">x</a>`)
      .join('');
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u === `${BASE}/`) return html(home);
      return new Response('down', { status: 500 });
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 10 } }, {});
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(30);
  });

  it('counts redirect hops against the budget', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: '/loop' } })
    );
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 10 } }, {});
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(30);
    expect(client.sendText).toHaveBeenCalledWith(1, 'چیزی برای میرور یافت نشد.');
  });
});
