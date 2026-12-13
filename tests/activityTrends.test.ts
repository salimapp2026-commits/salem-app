// Activity trends (native/src/lib/heartRate.ts → summarizeSteps): steps are added, not averaged.
import { describe, expect, it } from 'vitest';
import { niceTop, summarizeSteps } from '../native/src/lib/heartRate';

const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).toISOString();
const row = (iso: string, v: number) => ({ value_numeric: v, captured_at: iso, source: 'band' });

describe('summarizeSteps', () => {
  it('today: total, half-hour line, quietest and busiest hour', () => {
    const s = summarizeSteps([row(at(19, 6, 0), 100), row(at(19, 6, 20), 150), row(at(19, 8, 10), 900), row(at(19, 8, 40), 1200), row(at(19, 9, 40), 50)], 'today');
    expect(s.total).toBe(2400);
    expect(s.points.map((p) => p.v)).toEqual([250, 900, 1200, 50]);
    expect(s.low?.value).toBe(50);
    expect(new Date(s.low!.at).getHours()).toBe(9);
    expect(s.high?.value).toBe(2100);
    expect(new Date(s.high!.at).getHours()).toBe(8);
    expect(s.daily).toBe(false);
    expect(s.top).toBe(2000);
  });
  it('week: a point a day, headline is the average day, extremes are days', () => {
    const s = summarizeSteps([row(at(17, 9), 1000), row(at(17, 15), 1000), row(at(18, 10), 3000), row(at(19, 8), 500)], 'week');
    expect(s.points.map((p) => p.v)).toEqual([2000, 3000, 500]);
    expect(s.total).toBe(1833);
    expect(s.low?.value).toBe(500);
    expect(new Date(s.high!.at).getDate()).toBe(18);
    expect(s.daily).toBe(true);
  });
  it('no readings', () => {
    const s = summarizeSteps([], 'month');
    expect(s.count).toBe(0);
    expect(s.total).toBe(0);
    expect(s.last).toBeNull();
  });
  it('niceTop', () => {
    expect(niceTop(1200)).toBe(2000);
    expect(niceTop(4600)).toBe(5000);
    expect(niceTop(5000)).toBe(10000);
    expect(niceTop(0)).toBe(100);
  });
});
