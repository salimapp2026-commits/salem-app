// Caregiver home (Figma "care giver home", 187:123): the Daily check-in card and the
// Health reports bars. Pure: no imports, so the root vitest suite tests it directly.
//
//   checkIn      the elder's mood answer, only when the elder shares their mood
//   dailyBars    one bar a day for 7 or 30 days (today's bar is darker), scaled to the
//                tallest day; days without readings have no bar
//   rangeLabel   "October 13–19" / "November 28 – December 4"

export type MoodRow = { day: string; mood: number; updated_at: string };
export type CheckIn = { kind: 'done' | 'waiting' | 'private'; mood: 'good' | 'okay' | 'low' | null };

/** Hidden (null) while we don't know whether the elder shares their mood (Rafiq chat off
 *  or still loading). An answer counts for today when it is under a day old. */
export function checkIn(shared: boolean | null | undefined, row: MoodRow | null, nowMs: number): CheckIn | null {
  if (shared == null) return null;
  if (!shared) return { kind: 'private', mood: null };
  const fresh = row && nowMs - Date.parse(row.updated_at) < 24 * 3_600_000;
  if (!row || !fresh) return { kind: 'waiting', mood: null };
  return { kind: 'done', mood: row.mood >= 3 ? 'good' : row.mood === 2 ? 'okay' : 'low' };
}

/** "2026-12-11" in local time. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export type Bar = { day: string; value: number | null; height: number; today: boolean };

/** The last `days` days ending today. `today` (e.g. the latest reading or today's steps)
 *  fills today's bar when the nightly summary hasn't got a row for today yet. */
export function dailyBars(points: { day: string; value: number }[], days: number, nowMs: number, today: number | null, maxH = 65): Bar[] {
  const by = new Map(points.map((p) => [p.day, p.value]));
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(nowMs);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    keys.push(dayKey(d));
  }
  const todayKey = keys[keys.length - 1];
  const values = keys.map((k) => (k === todayKey ? by.get(k) ?? today : by.get(k) ?? null));
  const top = Math.max(0, ...values.map((v) => v ?? 0));
  return keys.map((k, i) => {
    const v = values[i];
    return { day: k, value: v, today: k === todayKey, height: v != null && top > 0 ? Math.max(4, Math.round((maxH * v) / top)) : 0 };
  });
}

/** "October 13–19" in one month, "November 28 – December 4" across two. */
export function rangeLabel(firstKey: string, lastKey: string, locale = 'en-US'): string {
  const a = new Date(`${firstKey}T12:00:00`);
  const b = new Date(`${lastKey}T12:00:00`);
  const month = (d: Date) => d.toLocaleDateString(locale, { month: 'long' });
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${month(a)} ${a.getDate()}–${b.getDate()}`;
  return `${month(a)} ${a.getDate()} – ${month(b)} ${b.getDate()}`;
}

/** The frame's step goal ("Goal: 4k steps", "60% of 4,000-step goal"). */
export const STEP_GOAL = 4000;
