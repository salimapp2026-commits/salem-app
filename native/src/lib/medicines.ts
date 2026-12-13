// Medicines with reminder times (step32i). A medicine is one or more daily
// reminders (kind 'medication') with the same title — one row per time of day.
// Only the elder and their primary caretaker may add or stop one (founder,
// 2026-11-04); the server refuses everyone else.
import { supabase } from '@/lib/supabase';
import { DEFAULT_RULES, type DoseRow, type ReminderRules } from './medicineSchedule';

export type Medicine = {
  title: string;
  /** "08:00", sorted */
  times: string[];
  /** the reminder rows behind it, same order as times */
  ids: string[];
  /** step36a: "One tablet after breakfast"; the two switches (on until the server says) */
  notes?: string | null;
  remindAgain?: boolean;
  notifyCaretaker?: boolean;
};

type Row = {
  id: string; title: string; local_time: string | null;
  notes?: string | null; remind_again?: boolean | null; notify_caretaker?: boolean | null;
};

export const MAX_TIMES = 6;

/** "8" / "08" / "8:5" / "8:05" / "0805" / "20.30" → "08:05"; anything else → null. */
export function parseTime(raw: string): string | null {
  const s = raw.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const m = s.match(/^(\d{1,2})(?:[:.\s]?(\d{1,2}))?$/) ?? s.match(/^(\d{2})(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Adds a time to the list once, kept in order, at most MAX_TIMES. */
export function addTime(times: string[], t: string): string[] {
  if (times.includes(t) || times.length >= MAX_TIMES) return times;
  return [...times, t].sort();
}

/** Reminder rows → medicines, by title, in order of their first time. */
export function groupMedicines(rows: Row[]): Medicine[] {
  const by = new Map<string, { t: string; id: string; r: Row }[]>();
  for (const r of rows) {
    if (!r.local_time) continue;
    const list = by.get(r.title) ?? [];
    list.push({ t: r.local_time.slice(0, 5), id: r.id, r });
    by.set(r.title, list);
  }
  return [...by.entries()]
    .map(([title, list]): Medicine => {
      list.sort((a, b) => a.t.localeCompare(b.t));
      const m: Medicine = { title, times: list.map((x) => x.t), ids: list.map((x) => x.id) };
      // step36a fields only when the server has them (older servers: the shape stays as before).
      const first = list[0].r;
      if ('notes' in first) m.notes = list.find((x) => x.r.notes)?.r.notes ?? null;
      if ('remind_again' in first) m.remindAgain = list.every((x) => x.r.remind_again !== false);
      if ('notify_caretaker' in first) m.notifyCaretaker = list.every((x) => x.r.notify_caretaker !== false);
      return m;
    })
    .sort((a, b) => a.times[0].localeCompare(b.times[0]) || a.title.localeCompare(b.title));
}

export async function listMedicines(elderId: string): Promise<Medicine[]> {
  const { data, error } = await supabase
    .from('reminders')
    .select('*')
    .eq('elder_id', elderId)
    .eq('kind', 'medication')
    .eq('active', true);
  if (error) throw error;
  return groupMedicines((data ?? []) as Row[]);
}

export async function addMedicine(elderId: string, name: string, dose: string, times: string[], notes = ''): Promise<void> {
  const args: Record<string, unknown> = {
    p_elder_id: elderId,
    p_name: name.trim(),
    p_dose: dose.trim() || null,
    p_times: times,
  };
  // Sent only when given: the 4-argument call keeps working on a server without step36a.
  if (notes.trim()) args.p_notes = notes.trim();
  const { error } = await supabase.rpc('add_medicine', args);
  if (error) throw error;
}

/** Today's doses (local day) of an elder's medicines, with when each was answered. */
export async function listTodayDoses(elderId: string, now = new Date()): Promise<DoseRow[]> {
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 86_400_000);
  const { data, error } = await supabase
    .from('reminder_events')
    .select('id, reminder_id, scheduled_at, status, responded_at, reminders!inner(kind)')
    .eq('elder_id', elderId)
    .eq('reminders.kind', 'medication')
    .gte('scheduled_at', from.toISOString())
    .lt('scheduled_at', to.toISOString())
    .order('scheduled_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as unknown as DoseRow[]).map(({ id, reminder_id, scheduled_at, status, responded_at }) =>
    ({ id, reminder_id, scheduled_at, status, responded_at }));
}

/** The server's real reminder minutes (step36a); the live defaults on an older server. */
export async function reminderRules(): Promise<ReminderRules> {
  const { data, error } = await supabase.rpc('medicine_reminder_rules');
  if (error || !data) return DEFAULT_RULES;
  return { ...DEFAULT_RULES, ...(data as Partial<ReminderRules>) };
}

/** A step36a function is missing: the server needs the update (PostgREST "function not found"). */
export const needsServerUpdate = (e: unknown) =>
  !!e && typeof e === 'object' && (e as { code?: string }).code === 'PGRST202';

/** Moves one time of a medicine (the row keeps its id). */
export async function setMedicineTime(reminderId: string, time: string): Promise<void> {
  const { error } = await supabase.rpc('set_medicine_time', { p_reminder_id: reminderId, p_time: time });
  if (error) throw error;
}

/** The "Remind me" / "Notify … if unconfirmed" switches for every time of a medicine. */
export async function setMedicineSettings(m: Medicine, s: { remindAgain?: boolean; notifyCaretaker?: boolean }): Promise<void> {
  const { error } = await supabase.rpc('set_medicine_settings', {
    p_reminder_ids: m.ids,
    p_remind_again: s.remindAgain ?? null,
    p_notify_caretaker: s.notifyCaretaker ?? null,
  });
  if (error) throw error;
}

/** "One tablet after breakfast" for every time of a medicine ("" clears it). */
export async function setMedicineNotes(m: Medicine, notes: string): Promise<void> {
  const { error } = await supabase.rpc('set_medicine_notes', { p_reminder_ids: m.ids, p_notes: notes.trim() });
  if (error) throw error;
}

/** The elder's doctor in the care circle (for "Ask Dr. to review"), or null. */
export async function circleDoctor(elderId: string): Promise<{ user_id: string; name: string | null } | null> {
  const { data, error } = await supabase
    .from('care_circle_members')
    .select('user_id, profiles:profiles!care_circle_members_user_id_fkey(display_name), care_circles!inner(elder_id)')
    .eq('care_circles.elder_id', elderId)
    .eq('member_role', 'doctor')
    .eq('status', 'active')
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as unknown as { user_id: string; profiles: { display_name: string | null } | null }[])[0];
  return row ? { user_id: row.user_id, name: row.profiles?.display_name ?? null } : null;
}

/** Stops every time of a medicine. */
export async function stopMedicine(m: Medicine): Promise<void> {
  for (const id of m.ids) {
    const { error } = await supabase.rpc('stop_medicine', { p_reminder_id: id });
    if (error) throw error;
  }
}

/** The elders whose medicines this user may change: themselves (an elder), or each
 *  elder whose circle they are the active primary caretaker of. */
export async function elderIdsIManage(userId: string, isElder: boolean): Promise<string[]> {
  if (isElder) return [userId];
  const { data, error } = await supabase
    .from('care_circle_members')
    .select('care_circles!inner(elder_id)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .eq('member_role', 'primary_caretaker');
  if (error) throw error;
  return ((data ?? []) as unknown as { care_circles: { elder_id: string } }[]).map((r) => r.care_circles.elder_id);
}
