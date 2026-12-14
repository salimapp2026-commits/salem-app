// Heart rate trends (native/src/lib/heartRate.ts): range starts, lowest / highest, the
// chart's lines and ticks, and the gaps behind "No gaps recorded in this period".
import { describe, expect, it } from 'vitest';
import { GAP_MS, rangeStart, summarize } from '../native/src/lib/heartRate';

const at = (hhmm: string) => `2026-10-19T${hhmm}:00.000Z`;
const row = (hhmm: string, v: number | null, source = 'band') => ({ value_numeric: v, captured_at: at(hhmm), source });

describe('rangeStart', () => {
  it('Today starts at local midnight; Week and Month go 7 and 30 days back', () => {
    const now = new Date(2026, 9, 19, 9, 40).getTime();
    expect(rangeStart('today', now)).toBe(new Date(2026, 9, 19, 0, 0).getTime());
    expect(now - rangeStart('week', now)).toBe(7 * 86_400_000);
    expect(now - rangeStart('month', now)).toBe(30 * 86_400_000);
  });
});

describe('summarize', () => {
  // The Figma morning: 6:00 → 9:40, lowest 68 at 6:00, highest 86 at 8:40, last 74 at 9:40.
  const morning = [row('06:00', 68), row('06:20', 70), row('07:15', 74), row('08:00', 72), row('08:40', 86), row('09:10', 79), row('09:40', 74)];

  it('the Figma morning: last, lowest, highest with their times; top line 90', () => {
    const s = summarize(morning, 'today');
    expect(s.count).toBe(7);
    expect(s.last).toEqual({ value: 74, at: at('09:40'), source: 'band' });
    expect(s.low).toEqual({ value: 68, at: at('06:00') });
    expect(s.high).toEqual({ value: 86, at: at('08:40') });
    expect(s.top).toBe(90);
    expect(s.bottom).toBe(60);
    expect(s.gaps).toBe(3); // 6:20→7:15 (55), 7:15→8:00 (45), 8:00→8:40 (40); 30 exactly is not a gap
  });

  it('four ticks from the first to the last reading', () => {
    const s = summarize(morning, 'today');
    expect(s.ticks.map((t) => new Date(t).toISOString().slice(11, 16))).toEqual(['06:00', '07:13', '08:26', '09:40']);
  });

  it('readings every 10 minutes have no gaps; unordered input is sorted', () => {
    const steady = ['09:00', '08:30', '08:40', '08:50', '08:20', '08:10', '08:00'].map((t, i) => row(t, 70 + i));
    const s = summarize(steady, 'today');
    expect(s.gaps).toBe(0);
    expect(s.points[0].t).toBe(Date.parse(at('08:00')));
    expect(s.points.length).toBeLessThanOrEqual(48);
  });

  it('a round highest reading still leaves room above it (80 → top 90)', () => {
    expect(summarize([row('08:00', 70), row('08:10', 80)], 'today').top).toBe(90);
  });

  it('nothing to show: empty, no-value and impossible readings', () => {
    const s = summarize([row('08:00', null), row('08:10', 0), row('08:20', 400)], 'today');
    expect(s.count).toBe(0);
    expect(s.last).toBeNull();
    expect(s.ticks).toEqual([]);
  });

  it('one reading: one tick, no gaps', () => {
    const s = summarize([row('08:00', 72)], 'today');
    expect(s.ticks).toHaveLength(1);
    expect(s.gaps).toBe(0);
    expect(s.points).toEqual([{ t: Date.parse(at('08:00')), v: 72 }]);
  });

  it('a gap means longer than the range allows: 30 min today, 3 h a week', () => {
    expect(GAP_MS.today).toBe(30 * 60_000);
    const twoHours = [row('06:00', 70), row('08:00', 71)];
    expect(summarize(twoHours, 'today').gaps).toBe(1);
    expect(summarize(twoHours, 'week').gaps).toBe(0);
  });
});

describe('the line breaks only where readings are missing', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 10, 14) + h * 3600_000).toISOString();
  const hourly = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ value_numeric: 60 + (i % 24), captured_at: at(from + i) }));

  it('joins a month and a week of hourly readings into one line', () => {
    expect(summarize(hourly(0, 30 * 24), 'month').points.filter((p) => p.gap)).toEqual([]);
    expect(summarize(hourly(0, 7 * 24), 'week').points.filter((p) => p.gap)).toEqual([]);
  });

  it('still breaks it at a real gap, once', () => {
    const s = summarize([...hourly(0, 10 * 24), ...hourly(12 * 24, 30 * 24)], 'month');
    expect(s.gaps).toBe(1);
    expect(s.points.filter((p) => p.gap)).toHaveLength(1);
  });
});
