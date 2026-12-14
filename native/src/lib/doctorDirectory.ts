// The doctor directory (step36b): what each pill shows, and the favourites kept on the phone.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type DirectoryDoctor = {
  id: string;
  name: string | null;
  specialty: string | null;
  clinic_address: string | null;
  in_my_circle: boolean;
  messaged: boolean;
  /** step38a: degree and experience, and what the family pays a month (the doctor's price + 15 %).
   *  Missing until step38a is on the server; null when the doctor hasn't set a price. */
  qualifications?: string | null;
  price_egp?: number | null;
};

/** Salem's markup on the doctor's own price (BUSINESS_PLAN: 1,000 → 1,150). The server decides
 *  the real figure (step38a); this only shows the doctor what families will see. */
export const familyPrice = (doctorPrice: number): number => Math.round(doctorPrice * 1.15);
export const PRICE_MIN = 50;
export const PRICE_MAX = 20000;

/** What a doctor typed as their monthly price: a whole number in range, null when empty. */
export function parsePrice(text: string): number | null | 'bad' {
  const s = text.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,٬\s]/g, '');
  if (!s) return null;
  if (!/^\d+$/.test(s)) return 'bad';
  const n = Number(s);
  return n >= PRICE_MIN && n <= PRICE_MAX ? n : 'bad';
}

/** Favorites = hearted on this phone · History = you have talked · Following = in your care circle. */
export type Pill = 'favorites' | 'history' | 'following';

export function pickDoctors(rows: DirectoryDoctor[], pill: Pill | null, favorites: ReadonlySet<string>): DirectoryDoctor[] {
  if (pill === 'favorites') return rows.filter((d) => favorites.has(d.id));
  if (pill === 'history') return rows.filter((d) => d.messaged);
  if (pill === 'following') return rows.filter((d) => d.in_my_circle);
  return rows;
}

/** The directory isn't on the server yet (step36b not applied): PostgREST says the function is missing. */
export function directoryMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883' || /doctor_directory/.test(error.message ?? '');
}

const KEY = 'salem.doctorFavorites';

export function parseFavorites(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : [];
  } catch {
    return [];
  }
}

export async function loadFavorites(): Promise<string[]> {
  return parseFavorites(await AsyncStorage.getItem(KEY).catch(() => null));
}

export async function saveFavorites(ids: string[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(ids.slice(0, 200))).catch(() => {});
}
