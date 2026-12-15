import { describe, it, expect } from 'vitest';
import { safeName } from '../src/lib/util.js';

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
