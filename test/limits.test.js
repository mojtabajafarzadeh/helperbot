import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { maxUploadBytesFor, TooLargeError } from '../src/lib/net.js';
import { handleDl } from '../src/handlers/dl.js';
import { handleGh } from '../src/handlers/gh.js';
import { PLATFORMS } from '../src/lib/platforms.js';

describe('maxUploadBytesFor', () => {
  it('defaults to 50 MB for telegram', () => {
    expect(maxUploadBytesFor('tg', {})).toBe(50 * 1024 * 1024);
  });

  it('reads MAX_FILE_MB when set', () => {
    expect(maxUploadBytesFor('tg', { MAX_FILE_MB: '10' })).toBe(10 * 1024 * 1024);
  });

  it('falls back to the default for invalid values', () => {
    for (const bad of ['0', '-1', 'abc', '', '1.5']) {
      expect(maxUploadBytesFor('tg', { MAX_FILE_MB: bad })).toBe(50 * 1024 * 1024);
    }
  });

  it('never exceeds the per-platform cap', () => {
    expect(maxUploadBytesFor('bale', { MAX_FILE_MB: '500' })).toBe(PLATFORMS.bale.maxUploadBytes);
  });
});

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

describe('per-platform download cap', () => {
  it('rejects a telegram download over MAX_FILE_MB', async () => {
    fetchMock.mockResolvedValue(
      new Response('x', { status: 200, headers: { 'content-length': '20000000' } })
    );
    const client = fakeClient();
    await expect(
      handleDl(
        client,
        1,
        { name: 'dl', args: { url: 'https://example.com/f.zip' } },
        { maxBytes: maxUploadBytesFor('tg', { MAX_FILE_MB: '10' }) }
      )
    ).rejects.toBeInstanceOf(TooLargeError);
    expect(client.sendDocumentBytes).not.toHaveBeenCalled();
  });

  it('applies the same cap to /gh', async () => {
    fetchMock.mockResolvedValue(
      new Response('x', { status: 200, headers: { 'content-length': '20000000' } })
    );
    const client = fakeClient();
    await expect(
      handleGh(
        client,
        1,
        { name: 'gh', args: { repo: 'owner/repo' } },
        { maxBytes: maxUploadBytesFor('tg', { MAX_FILE_MB: '10' }) }
      )
    ).rejects.toBeInstanceOf(TooLargeError);
  });
});
