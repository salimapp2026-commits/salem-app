// The elder's Care Circle screen (Figma "Elder CareCircle", 187:780): what the circle's
// family members may see, from their real permission columns. Pure: no imports, so the
// root vitest suite tests it directly.
//
// The elder owns their circle's member rows (row-level security policy ccm_write), so the
// switches write the columns directly. Doctors are never changed here: they keep what the
// medical role needs.

export type CircleMember = {
  user_id: string;
  member_role: string;            // primary_caretaker | family | doctor
  can_read_health: boolean | null;
  can_read_location: boolean | null;
};

/** The roles the switches change. */
export const FAMILY_ROLES = ['primary_caretaker', 'family'] as const;

export type Sharing = {
  /** People in the circle, the elder included ("3 members"). */
  count: number;
  /** Family members (caregivers) — the people the switches act on. */
  family: number;
  /** On when every family member has it; null with no family members (nothing to switch). */
  health: boolean | null;
  location: boolean | null;
};

export function sharing(members: CircleMember[]): Sharing {
  const fam = members.filter((m) => (FAMILY_ROLES as readonly string[]).includes(m.member_role));
  const all = (k: 'can_read_health' | 'can_read_location') => (fam.length ? fam.every((m) => m[k] === true) : null);
  return { count: members.length + 1, family: fam.length, health: all('can_read_health'), location: all('can_read_location') };
}
