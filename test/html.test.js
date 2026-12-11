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

// Serves a fixed table of URLs; anything else is a 404.
function serveSite(site) {
  fetchMock.mockImplementation(async (url) => {
    return site[String(url)] ?? new Response('nope', { status: 404 });
  });
}

describe('/html redirects', () => {
  it('saves a start URL that redirects to a directory as dir/index.html', async () => {
    serveSite({
      [`${BASE}/dir`]: new Response(null, { status: 301, headers: { location: '/dir/' } }),
      [`${BASE}/dir/`]: html('<a href="sub.html">sub</a>'),
      [`${BASE}/dir/sub.html`]: html('SUB'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: `${BASE}/dir`, pages: 5 } }, {});
    const [, zip] = client.sendDocumentBytes.mock.calls[0];
    const names = Object.keys(unzipSync(zip));
    expect(names).toContain('dir/index.html');
    expect(names).toContain('dir/sub.html');
    expect(names).not.toContain('dir');
  });

  it('adopts the final https URL of the start page as the crawl base', async () => {
    serveSite({
      'http://site.example/': new Response(null, {
        status: 301,
        headers: { location: 'https://site.example/' },
      }),
      [`${BASE}/`]: html('<a href="/a">a</a><a href="/b">b</a>'),
      [`${BASE}/a`]: html('A'),
      [`${BASE}/b`]: html('B'),
    });
    const client = fakeClient();
    await handleHtml(
      client,
      1,
      { name: 'html', args: { url: 'http://site.example', pages: 5 } },
      {}
    );
    const fetched = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(fetched).toContain(`${BASE}/a`);
    expect(fetched).toContain(`${BASE}/b`);
    const [, zip] = client.sendDocumentBytes.mock.calls[0];
    expect(Object.keys(unzipSync(zip))).toHaveLength(3);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('3 از 3');
  });
});

describe('/html page quota', () => {
  it('does not count CSS/JS assets against the requested pages', async () => {
    serveSite({
      [`${BASE}/`]: html(
        '<link href="/style.css"><script src="/app.js"></script>' +
          '<a href="/a">a</a><a href="/b">b</a>'
      ),
      [`${BASE}/style.css`]: new Response('body{}', {
        headers: { 'content-type': 'text/css' },
      }),
      [`${BASE}/app.js`]: new Response('x', {
        headers: { 'content-type': 'text/javascript' },
      }),
      [`${BASE}/a`]: html('A'),
      [`${BASE}/b`]: html('B'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 3 } }, {});
    const [, zip] = client.sendDocumentBytes.mock.calls[0];
    // Three HTML pages, plus the two assets found on the home page.
    expect(Object.keys(unzipSync(zip)).sort()).toEqual([
      'a',
      'app.js',
      'b',
      'index.html',
      'style.css',
    ]);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('صفحات ذخیره‌شده: 3 از 3');
  });
});

describe('/html input validation', () => {
  it('replies in Persian when the URL cannot be parsed', async () => {
    const client = fakeClient();
    await expect(
      handleHtml(client, 1, { name: 'html', args: { url: 'not-a-url', pages: 1 } }, {})
    ).resolves.toBeUndefined();
    expect(client.sendText).toHaveBeenCalledWith(1, 'لینک نامعتبر است.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('replies in Persian for a non-http(s) URL', async () => {
    const client = fakeClient();
    await handleHtml(
      client,
      1,
      { name: 'html', args: { url: 'ftp://example.com/x', pages: 1 } },
      {}
    );
    expect(client.sendText).toHaveBeenCalledWith(1, 'فقط لینک http/https مجاز است.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
