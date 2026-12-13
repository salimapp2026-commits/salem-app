// The Medicines screen's schedule rules (Figma "Medication schedule", 187:2767). Pure: no
// imports, so the root vitest suite tests it directly.
//
//   medicineBadges  one status per medicine from today's doses:
//                   missed  > due now > next dose (the soonest upcoming one of all medicines)
//                   > not due yet > taken (every dose answered, at least one taken) > skipped
//   todaySummary    "3 medicines · 1 of 3 confirmed today"
//   escalation      the real minutes behind "Remind me" and "Notify … if unconfirmed"
//                   (step36a server rules), never the frame's sample numbers

export type DoseRow = {
  id: number;
  reminder_id: string;
  scheduled_at: string;
  status: 'pending' | 'done' | 'skipped' | 'snoozed' | 'missed';
  responded_at: string | null;
};

export type Badge =
  | { kind: 'missed'; at: string }
  | { kind: 'due'; at: string }
  | { kind: 'next'; at: string }
  | { kind: 'later'; at: string }
  | { kind: 'taken'; at: string }
  | { kind: 'skipped' }
  | { kind: 'none' };

/** Badges for medicines given as lists of reminder ids, in the same order. */
export function medicineBadges(meds: { ids: string[] }[], doses: DoseRow[], nowMs: number): Badge[] {
  const raw = meds.map((m): Badge => {
    const mine = doses
      .filter((d) => m.ids.includes(d.reminder_id))
      .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    if (!mine.length) return { kind: 'none' };
    const missed = mine.find((d) => d.status === 'missed');
    if (missed) return { kind: 'missed', at: missed.scheduled_at };
    const open = (d: DoseRow) => d.status === 'pending' || d.status === 'snoozed';
    const due = mine.find((d) => open(d) && Date.parse(d.scheduled_at) <= nowMs);
    if (due) return { kind: 'due', at: due.scheduled_at };
    const upcoming = mine.find((d) => open(d) && Date.parse(d.scheduled_at) > nowMs);
    if (upcoming) return { kind: 'later', at: upcoming.scheduled_at };
    const taken = mine.filter((d) => d.status === 'done');
    if (taken.length) {
      const last = taken.map((d) => d.responded_at ?? d.scheduled_at).sort().pop()!;
      return { kind: 'taken', at: last };
    }
    return { kind: 'skipped' };
  });
  // The soonest upcoming dose of all is "Next dose"; the others are "Not due yet".
  let soon = -1;
  raw.forEach((b, i) => {
    if (b.kind === 'later' && (soon < 0 || b.at < (raw[soon] as { at: string }).at)) soon = i;
  });
  return raw.map((b, i) => (i === soon && b.kind === 'later' ? { kind: 'next', at: b.at } : b));
}

/** Today's doses of these medicines: how many are confirmed taken, of how many. */
export function todaySummary(meds: { ids: string[] }[], doses: DoseRow[]): { medicines: number; taken: number; total: number } {
  const ids = new Set(meds.flatMap((m) => m.ids));
  const mine = doses.filter((d) => ids.has(d.reminder_id));
  return { medicines: meds.length, taken: mine.filter((d) => d.status === 'done').length, total: mine.length };
}

export type ReminderRules = { again_minutes: number; max_reminders: number; missed_minutes: number; notify_on: boolean };
/** The live values (app_config 'reminders') until the server answers. */
export const DEFAULT_RULES: ReminderRules = { again_minutes: 15, max_reminders: 3, missed_minutes: 60, notify_on: true };

/** Minutes after the scheduled time until the main caregiver is told (an unanswered dose):
 *  with "Remind me" the last push comes (max − 1) × again later, then missed after missed. */
export function notifyAfterMinutes(r: ReminderRules, remindAgain: boolean): number {
  return (remindAgain ? Math.max(0, r.max_reminders - 1) * r.again_minutes : 0) + r.missed_minutes;
}
