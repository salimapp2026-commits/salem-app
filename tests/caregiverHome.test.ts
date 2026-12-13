// Caregiver home (native/src/lib/caregiverHome.ts): the Daily check-in card's states and
// the Health reports bars.
import { describe, expect, it } from 'vitest';
import { checkIn, dailyBars, dayKey, rangeLabel } from '../native/src/lib/caregiverHome';

const NOW = new Date(2026, 9, 19, 9, 40).getTime();
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

describe('checkIn', () => {
  it('hidden until we know whether the elder shares their mood', () => {
    expect(checkIn(null, null, NOW)).toBeNull();
    expect(checkIn(undefined, { day: '2026-10-19', mood: 3, updated_at: hoursAgo(1) }, NOW)).toBeNull();
  });
  it('private: the mood is never shown, even when there is an answer', () => {
    expect(checkIn(false, { day: '2026-10-19', mood: 1, updated_at: hoursAgo(1) }, NOW)).toEqual({ kind: 'private', mood: null });
  });
  it('shared: 3 good, 2 okay, 1 low', () => {
    expect(checkIn(true, { day: '2026-10-19', mood: 3, updated_at: hoursAgo(1) }, NOW)).toEqual({ kind: 'done', mood: 'good' });
    expect(checkIn(true, { day: '2026-10-19', mood: 2, updated_at: hoursAgo(1) }, NOW)?.mood).toBe('okay');
    expect(checkIn(true, { day: '2026-10-19', mood: 1, updated_at: hoursAgo(1) }, NOW)?.mood).toBe('low');
  });
  it('shared but no answer in the last day: waiting', () => {
    expect(checkIn(true, null, NOW)).toEqual({ kind: 'waiting', mood: null });
    expect(checkIn(true, { day: '2026-10-18', mood: 3, updated_at: hoursAgo(25) }, NOW)?.kind).toBe('waiting');
  });
});

describe('dailyBars', () => {
  it('7 days ending today; today is last and marked', () => {
    const bars = dailyBars([], 7, NOW, null);
    expect(bars).toHaveLength(7);
    expect(bars[6]).toMatchObject({ day: '2026-10-19', today: true, value: null, height: 0 });
    expect(bars[0].day).toBe('2026-10-13');
  });
  it('scaled to the tallest day; missing days have no bar', () => {
    const bars = dailyBars([{ day: '2026-10-13', value: 80 }, { day: '2026-10-15', value: 40 }], 7, NOW, null);
    expect(bars[0].height).toBe(65);
    expect(bars[2].height).toBe(33);
    expect(bars[1]).toMatchObject({ value: null, height: 0 });
  });
  it("today's value fills today's bar only when the summary has no row for today", () => {
    expect(dailyBars([], 7, NOW, 2400)[6].value).toBe(2400);
    expect(dailyBars([{ day: '2026-10-19', value: 3000 }], 7, NOW, 2400)[6].value).toBe(3000);
  });
  it('30 days', () => {
    const bars = dailyBars([], 30, NOW, 1);
    expect(bars).toHaveLength(30);
    expect(bars[0].day).toBe('2026-09-20');
  });
});

describe('rangeLabel', () => {
  it('one month and two months', () => {
    expect(rangeLabel('2026-10-13', '2026-10-19')).toBe('October 13–19');
    expect(rangeLabel('2026-11-28', '2026-12-04')).toBe('November 28 – December 4');
  });
  it('dayKey is local', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
