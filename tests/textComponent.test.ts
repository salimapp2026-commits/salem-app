import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scaleSize, strongColor } from '../native/src/lib/a11yPrefs';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []);

describe('text size and high contrast', () => {
  it('every screen uses Salem’s Text, so the choice reaches all of them', () => {
    const own = files('native/src').filter((f) => !f.endsWith('components/Text.tsx')
      && (readFileSync(f, 'utf8').match(/import \{([^}]*)\} from 'react-native';/)?.[1] ?? '').split(',').some((n) => /^\s*(Text|TextInput)\s*$/.test(n)));
    expect(own).toEqual([]);
  });
  it('100 % changes nothing', () => {
    for (const n of [10, 13, 17, 36]) expect(scaleSize(n, 1)).toBe(n);
  });
  it('reading sizes grow in full, big titles less, and a bigger size never ends up smaller', () => {
    expect(scaleSize(16, 1.25)).toBe(20);
    expect(scaleSize(20, 1.5)).toBe(30);
    expect(scaleSize(40, 1.5)).toBe(40);
    for (const s of [1.15, 1.25, 1.3, 1.5]) for (let n = 8; n < 60; n++) expect(scaleSize(n + 1, s)).toBeGreaterThanOrEqual(scaleSize(n, s));
  });
  it('high contrast darkens greys, lifts pale blues, and leaves status colours alone', () => {
    expect(strongColor('#4C5671')).toBe('#0b0d1f');
    expect(strongColor('rgba(255, 255, 255, 0.5)')).toBe('#ffffff');
    for (const c of ['#b32634', '#176b56', '#ffffff', '#1a237e']) expect(strongColor(c)).toBe(c);
  });
});
