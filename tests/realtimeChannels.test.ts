// The 0.9.5-rafiq-test crash: two screens subscribed to the same realtime channel name,
// and supabase-js threw when the second one added its listener. Every channel name in
// the app must be unique per subscriber.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { uniqueChannel } from '../native/src/lib/realtime';

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
});

describe('realtime channels', () => {
  it('uniqueChannel never repeats a name', () => {
    const names = Array.from({ length: 50 }, () => uniqueChannel('elder-vitals-x'));
    expect(new Set(names).size).toBe(50);
    expect(names[0].startsWith('elder-vitals-x#')).toBe(true);
  });
  it('every .channel( call in the app goes through uniqueChannel', () => {
    const root = new URL('../native/src', import.meta.url).pathname;
    const bad = walk(root).flatMap((f) => (readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').match(/\.channel\((?!uniqueChannel\()[^)]*\)/g) ?? []).map((m) => `${f}: ${m}`));
    expect(bad).toEqual([]);
  });
});
