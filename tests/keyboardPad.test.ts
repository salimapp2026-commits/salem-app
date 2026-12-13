import { describe, expect, it } from 'vitest';
import { needsPad, nextPad } from '../native/src/lib/keyboardPadMath';

describe('keyboard pad (Android 16 ignores adjustResize)', () => {
  it('pads by the overlap when the keyboard covers the composer', () => {
    expect(nextPad(0, 2300, 1400)).toBe(900);
  });
  it('adds nothing when Android already resized (composer above the keyboard)', () => {
    expect(nextPad(0, 1380, 1400)).toBe(0);
  });
  it('keeps the current pad when the composer already sits on the keyboard', () => {
    expect(nextPad(900, 1400, 1400)).toBe(900);
  });
  it('shrinks when the keyboard gets shorter', () => {
    expect(nextPad(900, 1400, 1500)).toBe(800);
  });
});

describe('needsPad', () => {
  it('only on Android 15+ (Android 13 already resizes: padding there doubled the gap)', () => {
    expect(needsPad('android', 33)).toBe(false);
    expect(needsPad('android', 34)).toBe(false);
    expect(needsPad('android', 35)).toBe(true);
    expect(needsPad('android', 36)).toBe(true);
    expect(needsPad('ios', '18.0')).toBe(false);
  });
});
