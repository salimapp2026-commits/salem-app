import { describe, expect, it } from 'vitest';
import { prettyPhone, toE164 } from '../native/src/lib/phone';

describe('phone number in Settings', () => {
  it('keeps a number with its country code', () => {
    expect(toE164('+20 100 123 4567')).toBe('+201001234567');
    expect(toE164('0049 151-2345678')).toBe('+491512345678');
  });
  it('reads an Egyptian mobile written the local way, in either digits', () => {
    expect(toE164('01001234567')).toBe('+201001234567');
    expect(toE164('٠١٠٠١٢٣٤٥٦٧')).toBe('+201001234567');
  });
  it('shows an Egyptian number the way people write it', () => {
    expect(prettyPhone('+201001234567')).toBe('+20 100 123 4567');
    expect(prettyPhone('+491512345678')).toBe('+491512345678');
  });
  it('empty clears it; anything unclear is refused, never guessed', () => {
    expect(toE164('  ')).toBeNull();
    for (const bad of ['12345', '+0100123456', '0221234567', 'call me', '+20']) expect(toE164(bad)).toBeUndefined();
  });
});
