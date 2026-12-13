import { describe, expect, it } from 'vitest';
import { parseCorsOrigins } from '../../src/cors.js';

describe('parseCorsOrigins', () => {
  it('keeps exact origins and strips trailing slashes', () => {
    expect(parseCorsOrigins('http://localhost:3001, https://app.example.com/')).toEqual([
      'http://localhost:3001',
      'https://app.example.com',
    ]);
  });

  it('turns * entries into a pattern that matches one hostname segment', () => {
    const [re] = parseCorsOrigins('https://rapiddispatch-*.vercel.app') as RegExp[];
    expect(re!.test('https://rapiddispatch-abc123-team.vercel.app')).toBe(true);
    expect(re!.test('https://evil.com/https://rapiddispatch-x.vercel.app')).toBe(false);
    expect(re!.test('https://rapiddispatch-x.vercel.app.evil.com')).toBe(false);
  });

  it('a bare * allows every origin', () => {
    expect(parseCorsOrigins('*')).toBe(true);
  });
});
