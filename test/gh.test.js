import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { handleGh } from '../src/handlers/gh.js';

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('zipbytes', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const fakeClient = () => ({
  sendText: vi.fn(async () => {}),
  sendDocumentBytes: vi.fn(async () => {}),
});
const gh = (repo) => ({ name: 'gh', args: { repo } });

describe('/gh', () => {
  it('downloads from codeload /zip/HEAD, with no api.github.com lookup', async () => {
    const client = fakeClient();
    await handleGh(client, 1, gh('owner/repo'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://codeload.github.com/owner/repo/zip/HEAD');
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('api.github.com'))).toBe(false);
  });

  it('works for repos whose default branch is master or develop', async () => {
    for (const repo of ['old/master-repo', 'new/develop-repo']) {
      const client = fakeClient();
      await handleGh(client, 1, gh(repo));
      expect(client.sendDocumentBytes).toHaveBeenCalledTimes(1);
      const [, , filename] = client.sendDocumentBytes.mock.calls[0];
      expect(filename).toBe(repo.replace('/', '-') + '.zip');
    }
  });

  it('reports a failed download in Persian', async () => {
    fetchMock.mockResolvedValue(new Response('no', { status: 404 }));
    const client = fakeClient();
    await handleGh(client, 1, gh('owner/missing'));
    expect(client.sendText).toHaveBeenCalledWith(1, 'ریپو پیدا نشد یا خصوصی است.');
    expect(client.sendDocumentBytes).not.toHaveBeenCalled();
  });

  it('keeps the HTTP status for non-404 failures', async () => {
    fetchMock.mockResolvedValue(new Response('no', { status: 500 }));
    const client = fakeClient();
    await handleGh(client, 1, gh('owner/repo'));
    expect(client.sendText).toHaveBeenCalledWith(1, 'کلون ناموفق: HTTP 500');
  });

  it('rejects a malformed repo name without fetching', async () => {
    const client = fakeClient();
    await handleGh(client, 1, { name: 'gh', error: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.sendText).toHaveBeenCalled();
  });
});
