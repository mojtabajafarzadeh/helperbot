import { describe, it, expect } from 'vitest';
import { safeName, parseCommand } from '../src/lib/util.js';

describe('parseCommand user input table', () => {
  // [input, expected parseCommand output]
  const CASES = [
    ['/dl https://example.com/f.zip', { name: 'dl', args: { url: 'https://example.com/f.zip' } }],
    ['/dl https://example.com/a.zip\nhttps://example.com/b.zip', { name: 'dl', args: { url: 'https://example.com/a.zip' } }],
    ['/html https://example.com\n5', { name: 'html', args: { url: 'https://example.com', pages: 5 } }],
    ['/html https://example.com 5\nextra-junk', { name: 'html', args: { url: 'https://example.com', pages: 5 } }],
    ['/tg varzesh3', { name: 'tg', args: { channel: 'varzesh3', count: 20 } }],
    ['/tg @varzesh3 40', { name: 'tg', args: { channel: 'varzesh3', count: 40 } }],
    ['/tg https://t.me/varzesh3', { name: 'tg', args: { channel: 'varzesh3', count: 20 } }],
    ['/tg https://t.me/s/varzesh3?before=10 5', { name: 'tg', args: { channel: 'varzesh3', count: 5 } }],
    ['/tg t.me/varzesh3', { name: 'tg', args: { channel: 'varzesh3', count: 20 } }],
    ['/TG varzesh3', { name: 'tg', args: { channel: 'varzesh3', count: 20 } }],
    ['/tg varzesh3@helperbot 7', { name: 'tg', args: { channel: 'varzesh3', count: 7 } }],
    ['/tg@helperbot varzesh3', { name: 'tg', args: { channel: 'varzesh3', count: 20 } }],
    ['/tg !!!', { name: 'tg', error: true }],
    ['/tg ab', { name: 'tg', error: true }],
    ['/gh owner/repo', { name: 'gh', args: { repo: 'owner/repo' } }],
    ['/gh https://github.com/owner/repo', { name: 'gh', args: { repo: 'owner/repo' } }],
    ['/gh github.com/owner/repo.git', { name: 'gh', args: { repo: 'owner/repo' } }],
    ['/gh https://github.com/owner/repo/tree/main', { name: 'gh', args: { repo: 'owner/repo' } }],
    ['/gh ../..', { name: 'gh', error: true }],
    ['/gh .hidden/repo', { name: 'gh', error: true }],
    ['/gh owner/.repo', { name: 'gh', error: true }],
  ];
  it.each(CASES)('%s', (input, expected) => {
    expect(parseCommand(input)).toEqual(expected);
  });
});

describe('safeName', () => {
  it('keeps Persian letters and digits', () => {
    expect(safeName('گزارش-سالانه.pdf')).toBe('گزارش-سالانه.pdf');
  });

  it('separates words with one underscore and drops slashes', () => {
    expect(safeName('a b/c.zip')).toBe('a_b_c.zip');
  });

  it('falls back when only dots remain', () => {
    expect(safeName('../..')).toBe('file');
  });

  it('falls back when the name is only underscores and dots', () => {
    expect(safeName('...___')).toBe('file');
  });

  it('does not crash on emoji', () => {
    expect(() => safeName('report-📄.pdf')).not.toThrow();
    expect(safeName('report-📄.pdf')).toBe('report-_.pdf');
  });

  it('keeps Unicode letters passed through the fallback argument', () => {
    expect(safeName('', 'گزارش')).toBe('گزارش');
  });
});
