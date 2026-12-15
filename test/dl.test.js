import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { handleDl } from '../src/handlers/dl.js';

const START = 'https://example.com/download?id=1';

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const fakeClient = () => ({
  sendText: vi.fn(async () => {}),
  sendDocumentBytes: vi.fn(async () => {}),
});

const cmd = (url = START) => ({ name: 'dl', args: { url } });

const file = (body, headers = {}) => new Response(body, { status: 200, headers });

// The name the file was uploaded with.
const uploadedName = (client) => client.sendDocumentBytes.mock.calls[0][2];

describe('/dl file name', () => {
  it('uses the final URL after a redirect', async () => {
    fetchMock.mockImplementation(async (url) => {
      if (String(url) === START) {
        return new Response(null, {
          status: 302,
          headers: { location: '/files/report-2026.pdf' },
        });
      }
      return file('pdf');
    });
    const client = fakeClient();
    await handleDl(client, 1, cmd(), {});
    expect(uploadedName(client)).toBe('report-2026.pdf');
  });

  it('prefers a quoted Content-Disposition filename', async () => {
    fetchMock.mockResolvedValue(
      file('zip', { 'content-disposition': 'attachment; filename="my file.zip"' })
    );
    const client = fakeClient();
    await handleDl(client, 1, cmd(), {});
    expect(uploadedName(client)).toBe('my_file.zip');
  });

  it('decodes an RFC 5987 filename* value', async () => {
    fetchMock.mockResolvedValue(
      file('pdf', { 'content-disposition': "attachment; filename*=UTF-8''report%202026.pdf" })
    );
    const client = fakeClient();
    await handleDl(client, 1, cmd(), {});
    expect(uploadedName(client)).toBe('report_2026.pdf');
  });

  it('falls back to the last URL segment without a header', async () => {
    fetchMock.mockResolvedValue(file('zip'));
    const client = fakeClient();
    await handleDl(client, 1, cmd('https://example.com/archive.zip'), {});
    expect(uploadedName(client)).toBe('archive.zip');
  });

  it('keeps a Persian RFC 5987 filename intact', async () => {
    const fa = encodeURIComponent('گزارش-سالانه.pdf');
    fetchMock.mockResolvedValue(
      file('pdf', { 'content-disposition': `attachment; filename*=UTF-8''${fa}` })
    );
    const client = fakeClient();
    await handleDl(client, 1, cmd(), {});
    expect(uploadedName(client)).toBe('گزارش-سالانه.pdf');
  });

  it('falls back to "file" when the header name is only dots', async () => {
    fetchMock.mockResolvedValue(
      file('x', { 'content-disposition': 'attachment; filename=".."' })
    );
    const client = fakeClient();
    await handleDl(client, 1, cmd(), {});
    expect(uploadedName(client)).toBe('file');
  });
});
