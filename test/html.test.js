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
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('3 از 5');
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
      'a/index.html',
      'app.js',
      'b/index.html',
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

describe('/html redirect deduplication', () => {
  it('saves and counts a page once when links redirect to it', async () => {
    serveSite({
      [`${BASE}/real`]: html('<a href="/x">x</a><a href="/y">y</a>'),
      [`${BASE}/x`]: new Response(null, { status: 301, headers: { location: '/real' } }),
      [`${BASE}/y`]: new Response(null, { status: 302, headers: { location: '/real' } }),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: `${BASE}/real`, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    expect(names).toEqual(['real/index.html']);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('1 از 5');
    // Each alias costs a fetch plus its redirect hop (/real, /x, /real, /y, /real),
    // but the page body is stored and counted only once.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('keeps distinct final URLs that map to the same path', async () => {
    serveSite({
      [`${BASE}/dir`]: new Response(null, { status: 301, headers: { location: '/dir/' } }),
      [`${BASE}/dir/`]: html('<a href="/dir/index.html">same page</a>'),
      [`${BASE}/dir/index.html`]: html('INDEX'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: `${BASE}/dir`, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1])).sort();
    expect(names).toEqual(['dir/index.html', 'dir/index.html-1']);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('2 از 5');
  });
});

describe('/html page and asset priority', () => {
  it('crawls the requested pages before spending the budget on assets', async () => {
    const site = {};
    let head = '';
    for (let i = 1; i <= 25; i++) {
      head += `<link href="/s${i}.css">`;
      site[`${BASE}/s${i}.css`] = new Response('body{}', {
        headers: { 'content-type': 'text/css' },
      });
    }
    let body = '';
    for (let i = 1; i <= 9; i++) {
      body += `<a href="/p${i}">p</a>`;
      site[`${BASE}/p${i}`] = html(`P${i}`);
    }
    site[`${BASE}/`] = html(head + body);
    serveSite(site);

    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 10 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    expect(names.filter((n) => !n.endsWith('.css'))).toHaveLength(10);
    expect(names.some((n) => n.endsWith('.css'))).toBe(true);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(30);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('10 از 10');
  });

  it('still saves assets on a page-light site', async () => {
    serveSite({
      [`${BASE}/`]: html(
        '<link href="/style.css"><script src="/app.js"></script><a href="/a">a</a>'
      ),
      [`${BASE}/style.css`]: new Response('body{}', {
        headers: { 'content-type': 'text/css' },
      }),
      [`${BASE}/app.js`]: new Response('x', {
        headers: { 'content-type': 'text/javascript' },
      }),
      [`${BASE}/a`]: html('A'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1])).sort();
    expect(names).toEqual(['a/index.html', 'app.js', 'index.html', 'style.css']);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('2 از 5');
  });

  it('still sends what it collected when the budget runs out on assets', async () => {
    let head = '';
    for (let i = 0; i < 40; i++) head += `<link href="/a${i}.css">`;
    serveSite({ [`${BASE}/`]: html(head) });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 3 } }, {});
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(30);
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    expect(names).toEqual(['index.html']);
  });

  it('skips an asset that turns out to be a page once the quota is full', async () => {
    serveSite({
      [`${BASE}/`]: html('<link href="/style.css"><link href="/app.js">'),
      // Misconfigured servers sometimes answer a CSS/JS URL with an HTML page.
      [`${BASE}/style.css`]: html('CSS that is really a page'),
      [`${BASE}/app.js`]: html('JS that is really a page'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 1 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    expect(names).toEqual(['index.html']);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('1 از 1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('/html zip entry paths', () => {
  it('stores nested extensionless pages as index.html files', async () => {
    serveSite({
      [`${BASE}/`]: html('<a href="/blog">blog</a>'),
      [`${BASE}/blog`]: html('<a href="/blog/post">post</a>'),
      [`${BASE}/blog/post`]: html('POST'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1])).sort();
    expect(names).toEqual(['blog/index.html', 'blog/post/index.html', 'index.html']);
  });

  it('never makes one zip entry a folder prefix of another', async () => {
    serveSite({
      [`${BASE}/`]: html('<a href="/a">a</a><a href="/a/b">ab</a>'),
      [`${BASE}/a`]: html('A'),
      [`${BASE}/a/b`]: html('AB'),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    for (const a of names) {
      for (const b of names) {
        if (a !== b) expect(b.startsWith(a + '/')).toBe(false);
      }
    }
  });

  it('keeps dotted .html and asset paths unchanged', async () => {
    serveSite({
      [`${BASE}/`]: html('<a href="/a.html">a</a><link href="/style.css">'),
      [`${BASE}/a.html`]: html('A'),
      [`${BASE}/style.css`]: new Response('body{}', {
        headers: { 'content-type': 'text/css' },
      }),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1])).sort();
    expect(names).toEqual(['a.html', 'index.html', 'style.css']);
  });

  it('puts the query hash before the extension', async () => {
    serveSite({
      [`${BASE}/blog?p=2`]: html('BLOG'),
    });
    const client = fakeClient();
    await handleHtml(
      client,
      1,
      { name: 'html', args: { url: `${BASE}/blog?p=2`, pages: 1 } },
      {}
    );
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^blog\/index_[^/]+\.html$/);
  });

  it('suffixes a later file that would collide with an existing folder', async () => {
    serveSite({
      [`${BASE}/`]: html('<a href="/x/y">xy</a><a href="/x">x</a>'),
      [`${BASE}/x/y`]: html('XY'),
      [`${BASE}/x`]: new Response('css', { headers: { 'content-type': 'text/css' } }),
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1])).sort();
    expect(names).toEqual(['index.html', 'x-1', 'x/y/index.html']);
  });
});

describe('/html transient failures', () => {
  it('stores a page that failed once and succeeded on the next visit', async () => {
    let hits = 0;
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u === `${BASE}/`) return html('<a href="/x">x</a><a href="/y">y</a>');
      if (u === `${BASE}/x` || u === `${BASE}/y`) {
        return new Response(null, { status: 301, headers: { location: '/t' } });
      }
      if (u === `${BASE}/t`) {
        hits++;
        return hits === 1 ? new Response('busy', { status: 503 }) : html('T');
      }
      return new Response('nope', { status: 404 });
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    // The first visit to /t failed; the second one, reached through the other alias,
    // must not be skipped as a duplicate.
    expect(names).toContain('index.html');
    expect(names).toContain('t/index.html');
    expect(names).toHaveLength(2);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('2 از 5');
  });

  it('still stores a page only once when every visit succeeds', async () => {
    // The aliases lead back to the start page, so a stored page must still dedupe:
    // one entry, one counted page, and each alias costs a fetch plus its redirect hop.
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u === `${BASE}/`) return html('<a href="/x">x</a><a href="/y">y</a>');
      if (u === `${BASE}/x` || u === `${BASE}/y`) {
        return new Response(null, { status: 301, headers: { location: '/' } });
      }
      return new Response('nope', { status: 404 });
    });
    const client = fakeClient();
    await handleHtml(client, 1, { name: 'html', args: { url: BASE, pages: 5 } }, {});
    const names = Object.keys(unzipSync(client.sendDocumentBytes.mock.calls[0][1]));
    expect(names).toEqual(['index.html']);
    expect(client.sendDocumentBytes.mock.calls[0][3]).toContain('1 از 5');
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
