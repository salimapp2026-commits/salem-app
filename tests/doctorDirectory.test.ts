// The doctor directory's pills, "not on the server yet" check and favourites (native/src/lib/doctorDirectory.ts).
import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.mock('../native/node_modules/@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => { store.set(k, v); },
  },
}));

import { directoryMissing, familyPrice, loadFavorites, parseFavorites, parsePrice, pickDoctors, saveFavorites } from '../native/src/lib/doctorDirectory';

const d = (id: string, in_my_circle = false, messaged = false) =>
  ({ id, name: id, specialty: null, clinic_address: null, in_my_circle, messaged });
const rows = [d('a', true, true), d('b', false, true), d('c')];

describe('pickDoctors', () => {
  it('no pill: everyone', () => expect(pickDoctors(rows, null, new Set()).map((r) => r.id)).toEqual(['a', 'b', 'c']));
  it('Favorites: hearted on this phone', () => expect(pickDoctors(rows, 'favorites', new Set(['c', 'zz'])).map((r) => r.id)).toEqual(['c']));
  it('History: talked to', () => expect(pickDoctors(rows, 'history', new Set()).map((r) => r.id)).toEqual(['a', 'b']));
  it('Following: in my care circle', () => expect(pickDoctors(rows, 'following', new Set()).map((r) => r.id)).toEqual(['a']));
});

describe('directoryMissing', () => {
  it('the function not found on the server', () => {
    expect(directoryMissing({ code: 'PGRST202', message: 'Could not find the function public.doctor_directory' })).toBe(true);
    expect(directoryMissing({ code: '42883', message: 'function does not exist' })).toBe(true);
  });
  it('other errors are real errors', () => {
    expect(directoryMissing({ code: '500', message: 'timeout' })).toBe(false);
    expect(directoryMissing(null)).toBe(false);
  });
});

describe('favourites', () => {
  it('keeps only ids, survives bad data', () => {
    expect(parseFavorites('["a", 3, null, "b"]')).toEqual(['a', 'b']);
    expect(parseFavorites('{oops')).toEqual([]);
    expect(parseFavorites(null)).toEqual([]);
  });
  it('saved and loaded back', async () => {
    await saveFavorites(['x', 'y']);
    expect(await loadFavorites()).toEqual(['x', 'y']);
  });
});

describe('the doctor’s own price (step38a)', () => {
  it('reads what the doctor typed', () => {
    expect(['', ' 1,000 ', '٣٠٠', '49', '20001', '300.5', '-5', 'abc', '50', '20000'].map(parsePrice))
      .toEqual([null, 1000, 300, 'bad', 'bad', 'bad', 'bad', 'bad', 50, 20000]);
  });
  it('families see it + 15 %', () => expect([300, 400, 500, 1000].map(familyPrice)).toEqual([345, 460, 575, 1150]));
});
