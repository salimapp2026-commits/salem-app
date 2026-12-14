// Heart rate trends (Figma "HeartRateTrendsScreen", 187:429 caregiver / 187:310 elder).
// Pure: no imports, so the root vitest suite tests it directly.
//
//   rangeStart   where Today / Week / Month begin
//   summarize    last reading, lowest / highest (with their times), the chart points
//                (averaged into buckets), the chart's top line, four time-axis ticks,
//                and the gaps between readings ("No gaps recorded in this period")

export type Range = 'today' | 'week' | 'month';
export type HrRow = { value_numeric: number | null; captured_at: string; source?: string | null };

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Midnight today (local) for Today; 7 / 30 days back for Week / Month. */
export function rangeStart(range: Range, nowMs: number): number {
  if (range === 'week') return nowMs - 7 * DAY;
  if (range === 'month') return nowMs - 30 * DAY;
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** A pause longer than this between two readings counts as a gap. */
export const GAP_MS: Record<Range, number> = { today: 30 * MIN, week: 3 * 60 * MIN, month: 12 * 60 * MIN };
/** How many points the line is drawn from. */
export const BUCKETS: Record<Range, number> = { today: 48, week: 56, month: 60 };

export type HrSummary = {
  count: number;
  last: { value: number; at: string; source: string | null } | null;
  low: { value: number; at: string } | null;
  high: { value: number; at: string } | null;
  /** Bucket averages in time order; t in ms. gap: readings are missing somewhere since the
   *  point before, so the line breaks here. (Not judged from the points' own spacing: a month's
   *  points are 12 hours apart even when no reading is missing.) */
  points: { t: number; v: number; gap?: boolean }[];
  /** The chart's top line, e.g. 100 (bpm): the highest reading rounded up to the next 10. */
  top: number;
  /** The chart's bottom line: the lowest reading rounded down to the next 10. */
  bottom: number;
  /** Four evenly spaced ticks from the first to the last reading (ms). */
  ticks: number[];
  gaps: number;
  from: number | null;
  to: number | null;
};

/** Readings of one range (any order); values outside 25–250 bpm are ignored as noise. */
export function summarize(rows: HrRow[], range: Range): HrSummary {
  const good = rows
    .filter((r) => r.value_numeric != null && r.value_numeric >= 25 && r.value_numeric <= 250)
    .map((r) => ({ v: Math.round(r.value_numeric as number), t: Date.parse(r.captured_at), at: r.captured_at, source: r.source ?? null }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t);
  if (!good.length) {
    return { count: 0, last: null, low: null, high: null, points: [], top: 100, bottom: 50, ticks: [], gaps: 0, from: null, to: null };
  }
  const last = good[good.length - 1];
  let low = good[0];
  let high = good[0];
  for (const r of good) {
    if (r.v < low.v) low = r;
    if (r.v > high.v) high = r;
  }
  const from = good[0].t;
  const to = last.t;
  let gaps = 0;
  for (let i = 1; i < good.length; i++) if (good[i].t - good[i - 1].t > GAP_MS[range]) gaps++;

  // Bucket averages: the span from first to last reading in equal slices.
  const n = BUCKETS[range];
  const span = Math.max(1, to - from);
  const sums = new Array<number>(n).fill(0);
  const counts = new Array<number>(n).fill(0);
  const times = new Array<number>(n).fill(0);
  const broken = new Array<boolean>(n).fill(false);
  for (let k = 0; k < good.length; k++) {
    const r = good[k];
    const i = Math.min(n - 1, Math.floor(((r.t - from) / span) * n));
    sums[i] += r.v;
    counts[i]++;
    times[i] += r.t;
    if (k > 0 && r.t - good[k - 1].t > GAP_MS[range]) broken[i] = true;
  }
  const points = sums
    .map((s, i) => (counts[i] ? { t: Math.round(times[i] / counts[i]), v: Math.round(s / counts[i]), ...(broken[i] ? { gap: true } : {}) } : null))
    .filter((p): p is { t: number; v: number; gap?: boolean } => p !== null);

  const top = Math.max(10, Math.ceil(high.v / 10) * 10 + (high.v % 10 === 0 ? 10 : 0));
  const bottom = Math.max(0, Math.floor(low.v / 10) * 10 - (low.v % 10 === 0 ? 10 : 0));
  const ticks = good.length === 1 ? [from] : [0, 1, 2, 3].map((k) => Math.round(from + (span * k) / 3));
  return {
    count: good.length,
    last: { value: last.v, at: last.at, source: last.source },
    low: { value: low.v, at: low.at },
    high: { value: high.v, at: high.at },
    points, top, bottom, ticks, gaps, from, to,
  };
}

/** "Salem Band S1 · Connected" only while the band's last reading is this fresh. */
export const CONNECTED_MS = 5 * MIN;

// ── Activity trends (Figma "ActivityTrendsScreen", 187:664 caregiver / 187:549 elder) ──
// Step rows are counts since the previous row, so they are ADDED, never averaged.
//   Today: the line is steps per half hour; the headline is today's total; lowest /
//          highest are the quietest / busiest hour that has readings (its start time).
//   Week / Month: the line is a point a day (that day's total); the headline is the
//          average day; lowest / highest are the quietest / busiest day.

export type StepSummary = HrSummary & {
  /** Today: today's total. Week / Month: the average of the days that have readings. */
  total: number;
  /** True for Week / Month: points, lowest and highest are whole days. */
  daily: boolean;
  /** Two points further apart than this are not joined by the line. */
  pointGapMs: number;
};

const HOUR = 60 * MIN;
const localDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const localHalfHour = (ms: number) => { const d = new Date(ms); d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0); return d.getTime(); };
const localHour = (ms: number) => { const d = new Date(ms); d.setMinutes(0, 0, 0); return d.getTime(); };

/** A clean top line for the chart: 1, 2 or 5 × a power of ten, above the highest point. */
export function niceTop(max: number): number {
  if (max <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * p > max) return m * p;
  return 10 * p;
}

export function summarizeSteps(rows: HrRow[], range: Range): StepSummary {
  const good = rows
    .filter((r) => r.value_numeric != null && r.value_numeric >= 0 && r.value_numeric < 100_000)
    .map((r) => ({ v: r.value_numeric as number, t: Date.parse(r.captured_at), at: r.captured_at, source: r.source ?? null }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t);
  const daily = range !== 'today';
  const pointGapMs = daily ? 36 * HOUR : 90 * MIN;
  if (!good.length) {
    return { count: 0, last: null, low: null, high: null, points: [], top: 100, bottom: 0, ticks: [], gaps: 0, from: null, to: null, total: 0, daily, pointGapMs };
  }
  const group = (key: (ms: number) => number) => {
    const m = new Map<number, { sum: number; tSum: number; n: number }>();
    for (const r of good) {
      const k = key(r.t);
      const g = m.get(k) ?? { sum: 0, tSum: 0, n: 0 };
      g.sum += r.v; g.tSum += r.t; g.n++;
      m.set(k, g);
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  };
  // The line: half hours today, days for Week / Month (each point at its readings' mean time).
  const lineGroups = group(daily ? localDay : localHalfHour);
  const points = lineGroups.map(([, g]) => ({ t: Math.round(g.tSum / g.n), v: Math.round(g.sum) }));
  // Lowest / highest: hours today, days otherwise; "at" is the hour's / day's start.
  const extGroups = daily ? lineGroups : group(localHour);
  let low = extGroups[0];
  let high = extGroups[0];
  for (const e of extGroups) {
    if (e[1].sum < low[1].sum) low = e;
    if (e[1].sum > high[1].sum) high = e;
  }
  const sum = good.reduce((s, r) => s + r.v, 0);
  const total = Math.round(daily ? sum / lineGroups.length : sum);
  const from = good[0].t;
  const to = good[good.length - 1].t;
  let gaps = 0;
  for (let i = 1; i < good.length; i++) if (good[i].t - good[i - 1].t > GAP_MS[range]) gaps++;
  const span = Math.max(1, to - from);
  const last = good[good.length - 1];
  return {
    count: good.length,
    last: { value: Math.round(last.v), at: last.at, source: last.source },
    low: { value: Math.round(low[1].sum), at: new Date(low[0]).toISOString() },
    high: { value: Math.round(high[1].sum), at: new Date(high[0]).toISOString() },
    points,
    top: niceTop(Math.max(...points.map((p) => p.v))),
    bottom: 0,
    ticks: good.length === 1 ? [from] : [0, 1, 2, 3].map((k) => Math.round(from + (span * k) / 3)),
    gaps, from, to, total, daily, pointGapMs,
  };
}
