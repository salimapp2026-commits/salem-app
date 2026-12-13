// The elder's Care Circle switches (native/src/lib/elderCircle.ts).
import { describe, expect, it } from 'vitest';
import { sharing } from '../native/src/lib/elderCircle';

const m = (role: string, health: boolean, location: boolean) =>
  ({ user_id: role, member_role: role, can_read_health: health, can_read_location: location });

describe('sharing', () => {
  it('the frame: a caregiver and a doctor → 3 members, health on, location off', () => {
    expect(sharing([m('primary_caretaker', true, false), m('doctor', true, false)]))
      .toEqual({ count: 3, family: 1, health: true, location: false });
  });
  it('doctors never count for the switches', () => {
    expect(sharing([m('doctor', false, false)])).toEqual({ count: 2, family: 0, health: null, location: null });
  });
  it('on only when every family member has it', () => {
    const s = sharing([m('primary_caretaker', true, true), m('family', true, false)]);
    expect(s.health).toBe(true);
    expect(s.location).toBe(false);
  });
  it('alone: only the elder', () => {
    expect(sharing([])).toEqual({ count: 1, family: 0, health: null, location: null });
  });
});
