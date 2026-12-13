// The doctor directory (step36b): what each pill shows, and the favourites kept on the phone.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type DirectoryDoctor = {
  id: string;
  name: string | null;
  specialty: string | null;
  clinic_address: string | null;
  in_my_circle: boolean;
  messaged: boolean;
};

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
