import { describe, expect, it } from 'vitest';
import { A11Y_DEFAULTS, mergePrefs, readPrefs, VOICE_RATE } from '../native/src/lib/a11yPrefs';

describe('reading preferences', () => {
  it('reads the rows the server has today as the defaults', () => {
    expect(readPrefs({ text_scale: 1.0, voice_first: false, high_contrast: false })).toEqual(A11Y_DEFAULTS);
    expect(readPrefs(null)).toEqual(A11Y_DEFAULTS);
  });
  it('keeps the older 115 % and 130 % choices and refuses nonsense', () => {
    expect(readPrefs({ text_scale: 1.15 }).text_scale).toBe(1.15);
    expect(readPrefs({ text_scale: 1.3 }).text_scale).toBe(1.3);
    expect(readPrefs({ text_scale: 9 }).text_scale).toBe(1.5);
    expect(readPrefs({ text_scale: 0.2 }).text_scale).toBe(1);
    expect(readPrefs({ text_scale: 'big', voice_speed: 'warp', read_aloud: 'no' })).toEqual(A11Y_DEFAULTS);
  });
  it('a save from one screen never wipes the other screen’s keys', () => {
    const stored = { text_scale: 1.25, read_aloud: false, voice_speed: 'slow', later: 1 };
    expect(mergePrefs(stored, { voice_first: true })).toEqual({ ...stored, voice_first: true });
    expect(mergePrefs(null, { text_scale: 1.5 })).toEqual({ text_scale: 1.5 });
  });
  it('normal voice speed is the rate Rafiq always used', () => {
    expect(VOICE_RATE.normal).toBe(0.9);
    expect(VOICE_RATE.slow).toBeLessThan(0.9);
    expect(VOICE_RATE.fast).toBeGreaterThan(0.9);
  });
});
