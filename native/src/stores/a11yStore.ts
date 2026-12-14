// The signed-in person's reading preferences, held in memory so every Text reads them at
// once, kept on the phone for the next start, and saved to profiles.a11y_prefs.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { A11Y_DEFAULTS, mergePrefs, readPrefs, type A11yPrefs } from '@/lib/a11yPrefs';
import { supabase } from '@/lib/supabase';

type State = { userId: string | null; prefs: A11yPrefs };
export const useA11y = create<State>(() => ({ userId: null, prefs: A11Y_DEFAULTS }));

const cacheKey = (userId: string) => `salem:a11y:${userId}`;

/** On sign-in: the phone's copy first (no jump on start), then the server's. On sign-out: defaults. */
export async function loadA11y(userId: string | null): Promise<void> {
  if (!userId) {
    useA11y.setState({ userId: null, prefs: A11Y_DEFAULTS });
    return;
  }
  if (useA11y.getState().userId !== userId) useA11y.setState({ userId, prefs: A11Y_DEFAULTS });
  const still = () => useA11y.getState().userId === userId;
  try {
    const raw = await AsyncStorage.getItem(cacheKey(userId));
    if (raw && still()) useA11y.setState({ prefs: readPrefs(JSON.parse(raw)) });
  } catch { /* no copy on this phone */ }
  const { data, error } = await supabase.from('profiles').select('a11y_prefs').eq('id', userId).maybeSingle();
  if (error || !data || !still()) return;
  const prefs = readPrefs(data.a11y_prefs);
  useA11y.setState({ prefs });
  void AsyncStorage.setItem(cacheKey(userId), JSON.stringify(prefs)).catch(() => {});
}

/** Saves only what changed, over what the server has now. False: nothing was saved. */
export async function saveA11y(userId: string, patch: Partial<A11yPrefs>): Promise<boolean> {
  const now = await supabase.from('profiles').select('a11y_prefs').eq('id', userId).maybeSingle();
  if (now.error || !now.data) return false;
  const next = mergePrefs(now.data.a11y_prefs, patch);
  const { error } = await supabase.from('profiles').update({ a11y_prefs: next }).eq('id', userId);
  if (error) return false;
  const prefs = readPrefs(next);
  if (useA11y.getState().userId === userId || useA11y.getState().userId === null) useA11y.setState({ userId, prefs });
  void AsyncStorage.setItem(cacheKey(userId), JSON.stringify(prefs)).catch(() => {});
  return true;
}
