// SOS → dialer with the ambulance number (native/src/lib/emergency.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AMBULANCE_NUMBER,
  DIAL_AFTER_MAX_MS,
  ambulanceDialUrl,
  settledOrAfter,
} from '../native/src/lib/emergency';
import { HELP_NUMBERS } from '../native/src/lib/rafiqChat/lines';

describe('ambulance number', () => {
  it('opens the dialer (tel:), never places the call', () => {
    expect(ambulanceDialUrl()).toBe('tel:123');
  });
  it('is the same number Rafiq gives as "Ambulance"', () => {
    const ambulance = HELP_NUMBERS.find((h) => h.label.en === 'Ambulance');
    expect(ambulance?.phone).toBe(AMBULANCE_NUMBER);
  });
});

describe('settledOrAfter: the dialer never waits on a slow network', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const spy = (p: Promise<void>) => {
    let done = false;
    void p.then(() => { done = true; });
    return () => done;
  };

  it('goes as soon as everything has settled, failures included', async () => {
    const isDone = spy(settledOrAfter([Promise.resolve(1), Promise.reject(new Error('offline'))], DIAL_AFTER_MAX_MS));
    await vi.advanceTimersByTimeAsync(0);
    expect(isDone()).toBe(true);
  });

  it('goes after the cap when something never answers', async () => {
    const isDone = spy(settledOrAfter([new Promise(() => {})], DIAL_AFTER_MAX_MS));
    await vi.advanceTimersByTimeAsync(DIAL_AFTER_MAX_MS - 1);
    expect(isDone()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isDone()).toBe(true);
  });

  it('the cap is short enough for an emergency', () => {
    expect(DIAL_AFTER_MAX_MS).toBeLessThanOrEqual(5_000);
  });
});
