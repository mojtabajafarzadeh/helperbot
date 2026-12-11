import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isBlockedHost,
  fetchChecked,
  makeBudget,
  UnsafeTargetError,
  BudgetError,
} from '../src/lib/net.js';

const SELF = 'helperbot.example.workers.dev';

describe('isBlockedHost', () => {
  it.each([
    'localhost',
    'api.localhost',
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '[::1]',
    '[fc00::1]',
    '[fe80::1]',
    '[::ffff:127.0.0.1]',
  ])('blocks %s', (h) => {
    expect(isBlockedHost(h)).toBe(true);
  });

  it.each(['example.com', '8.8.8.8', '172.32.0.1', '[2001:4860:4860::8888]'])(
    'allows %s',
    (h) => {
      expect(isBlockedHost(h)).toBe(false);
    }
  );

  it('blocks the worker own hostname', () => {
    expect(isBlockedHost(SELF, SELF)).toBe(true);
  });
});

describe('fetchChecked', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses a private target in guard mode without fetching', async () => {
    await expect(
      fetchChecked('http://127.0.0.1:8080/x', { guard: true })
    ).rejects.toBeInstanceOf(UnsafeTargetError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a redirect into a private address', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'http://192.168.0.1/' } })
    );
    await expect(
      fetchChecked('https://example.com/a', { guard: true, selfHost: SELF })
    ).rejects.toBeInstanceOf(UnsafeTargetError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a redirect back to the worker itself', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 301, headers: { location: `https://${SELF}/webhook` } })
    );
    await expect(
      fetchChecked('https://example.com/a', { guard: true, selfHost: SELF })
    ).rejects.toBeInstanceOf(UnsafeTargetError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows redirects by hand and returns the final response', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: '/final' } }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    const { res, url } = await fetchChecked('https://example.com/a', {
      guard: true,
      selfHost: SELF,
    });
    expect(await res.text()).toBe('ok');
    expect(url.toString()).toBe('https://example.com/final');
    expect(fetchMock.mock.calls[0][1]).toEqual({ redirect: 'manual' });
  });

  it('stops after maxRedirects hops', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: '/loop' } })
    );
    await expect(
      fetchChecked('https://example.com/a', { maxRedirects: 2 })
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('counts every fetch against the budget', async () => {
    fetchMock.mockImplementation(async () => new Response('x', { status: 200 }));
    const budget = makeBudget(1);
    await fetchChecked('https://example.com/a', { budget });
    await expect(fetchChecked('https://example.com/b', { budget })).rejects.toBeInstanceOf(
      BudgetError
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not restrict targets outside guard mode', async () => {
    fetchMock.mockResolvedValueOnce(new Response('x', { status: 200 }));
    await fetchChecked('http://127.0.0.1/x');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
