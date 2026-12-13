// The elder's health history (step35a, founder 2026-12-08). Asked once after an elder chooses
// their role (Skip is fine), edited later from Settings / More by the elder or their primary
// caretaker, or by Rafiq after a Yes ("add this diagnosis to the history?"). Rafiq uses it for
// food advice and a simple diet plan. Writes go through set_health_profile, which checks
// can_manage_medicines on the server.
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export const CONDITIONS = ['diabetes', 'high_bp', 'heart', 'cholesterol', 'kidney', 'liver', 'thyroid',
  'anemia', 'osteoporosis', 'arthritis', 'gout', 'lungs', 'stroke'] as const;
export type Condition = typeof CONDITIONS[number];

export type HealthProfile = {
  conditions: Condition[];
  other: string;
  allergies: string;
  weight: string;   // as typed; parsed on save
  height: string;
};
export const EMPTY: HealthProfile = { conditions: [], other: '', allergies: '', weight: '', height: '' };

export async function loadHealth(elderId: string): Promise<HealthProfile> {
  const { data, error } = await supabase.from('elder_health_profiles')
    .select('conditions, other_conditions, allergies, weight_kg, height_cm').eq('elder_id', elderId).maybeSingle();
  if (error) throw error;
  if (!data) return EMPTY;
  return {
    conditions: ((data.conditions ?? []) as string[]).filter((c): c is Condition => (CONDITIONS as readonly string[]).includes(c)),
    other: data.other_conditions ?? '',
    allergies: data.allergies ?? '',
    weight: data.weight_kg != null ? String(Number(data.weight_kg)) : '',
    height: data.height_cm != null ? String(Number(data.height_cm)) : '',
  };
}

/** "٨٠" / "80.5" / "" → a number in range, null when empty; 'bad' when typed but out of range. */
export function parseNum(raw: string, lo: number, hi: number): number | null | 'bad' {
  const s = raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[٫,]/g, '.').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10) / 10 : 'bad';
}

export async function saveHealth(elderId: string, h: HealthProfile): Promise<void> {
  const w = parseNum(h.weight, 25, 250);
  const ht = parseNum(h.height, 100, 230);
  if (w === 'bad' || ht === 'bad') throw new Error('bad_number');
  const { error } = await supabase.rpc('set_health_profile', {
    p_elder: elderId, p_conditions: h.conditions, p_other: h.other.trim().slice(0, 300), p_allergies: h.allergies.trim().slice(0, 300),
    p_weight: w, p_height: ht, p_replace_conditions: true,
  });
  if (error) throw error;
}

/** Asked once per account, after the role (an elder only). Stored in the account's own
 *  metadata; also remembered in memory for this run of the app, so "Later" / Save always
 *  reach home even when the metadata can't be written (offline): never a loop away from SOS. */
let askedThisRun = false;
export function healthAsked(user: User | null | undefined): boolean {
  return askedThisRun || !!(user?.user_metadata as { health_asked_at?: unknown } | undefined)?.health_asked_at;
}
export async function markHealthAsked(): Promise<void> {
  askedThisRun = true;
  const { error } = await supabase.auth.updateUser({ data: { health_asked_at: new Date().toISOString() } });
  if (error) throw error;
}
