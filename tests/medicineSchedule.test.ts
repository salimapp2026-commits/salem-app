// The Medicines schedule rules (native/src/lib/medicineSchedule.ts): one honest badge per
// medicine from today's doses, the "x of y confirmed today" count, and the real minutes.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES, type DoseRow, medicineBadges, notifyAfterMinutes, todaySummary,
} from '../native/src/lib/medicineSchedule';

const NOW = Date.parse('2026-12-11T10:00:00Z');
const d = (id: number, rid: string, hhmm: string, status: DoseRow['status'], resp: string | null = null): DoseRow =>
  ({ id, reminder_id: rid, scheduled_at: `2026-12-11T${hhmm}:00.000Z`, status, responded_at: resp });

describe('medicine badges', () => {
  it('the Figma day: taken at 8:05, next dose, not due yet', () => {
    const meds = [{ ids: ['a'] }, { ids: ['m'] }, { ids: ['t'] }];
    const doses = [d(1, 'a', '06:00', 'done', '2026-12-11T06:05:00.000Z'), d(2, 'm', '12:00', 'pending'), d(3, 't', '18:00', 'pending')];
    expect(medicineBadges(meds, doses, NOW)).toEqual([
      { kind: 'taken', at: '2026-12-11T06:05:00.000Z' },
      { kind: 'next', at: '2026-12-11T12:00:00.000Z' },
      { kind: 'later', at: '2026-12-11T18:00:00.000Z' },
    ]);
  });
  it('missed beats due, due beats upcoming; an unanswered past dose is due now', () => {
    const meds = [{ ids: ['a', 'b'] }, { ids: ['c', 'e'] }];
    const doses = [d(1, 'a', '06:00', 'missed'), d(2, 'b', '09:00', 'pending'), d(3, 'c', '09:30', 'snoozed'), d(4, 'e', '20:00', 'pending')];
    expect(medicineBadges(meds, doses, NOW).map((b) => b.kind)).toEqual(['missed', 'due']);
  });
  it('a medicine with a later dose today is not "taken" yet; all skipped is skipped; none today is none', () => {
    const meds = [{ ids: ['a', 'b'] }, { ids: ['s'] }, { ids: ['z'] }];
    const doses = [d(1, 'a', '06:00', 'done'), d(2, 'b', '20:00', 'pending'), d(3, 's', '07:00', 'skipped')];
    expect(medicineBadges(meds, doses, NOW).map((b) => b.kind)).toEqual(['next', 'skipped', 'none']);
  });
  it('taken uses the last answer time, falling back to the scheduled time', () => {
    const doses = [d(1, 'a', '06:00', 'done'), d(2, 'b', '08:00', 'done', '2026-12-11T08:20:00.000Z')];
    expect(medicineBadges([{ ids: ['a', 'b'] }], doses, NOW)).toEqual([{ kind: 'taken', at: '2026-12-11T08:20:00.000Z' }]);
  });
});

describe('today summary', () => {
  it('counts only these medicines\' doses', () => {
    const doses = [d(1, 'a', '06:00', 'done'), d(2, 'm', '12:00', 'pending'), d(3, 't', '18:00', 'pending'), d(4, 'x', '07:00', 'done')];
    expect(todaySummary([{ ids: ['a'] }, { ids: ['m'] }, { ids: ['t'] }], doses)).toEqual({ medicines: 3, taken: 1, total: 3 });
  });
});

describe('escalation minutes', () => {
  it('with Remind me: two more pushes 15 apart, then missed after 60 → 90; without → 60', () => {
    expect(notifyAfterMinutes(DEFAULT_RULES, true)).toBe(90);
    expect(notifyAfterMinutes(DEFAULT_RULES, false)).toBe(60);
    expect(notifyAfterMinutes({ ...DEFAULT_RULES, max_reminders: 1 }, true)).toBe(60);
  });
});
