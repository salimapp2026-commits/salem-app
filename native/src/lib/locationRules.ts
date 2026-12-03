// When to ask the elder for location, and when the home screen shows "Turn on
// location…" (lib/locationPrompt.ts). Pure — no imports — so it is tested without a phone.

export type LocationState = 'granted' | 'denied' | 'unavailable';

/** Should the first-open explanation + Android's dialog be shown now? Elders on Android only, once. */
export function shouldAskLocation(p: {
  platform: string;
  isElder: boolean;
  permission: LocationState | null;
  alreadyAsked: boolean;
}): boolean {
  return p.platform === 'android' && p.isElder && p.permission === 'denied' && !p.alreadyAsked;
}

/** Should the elder's home show "Turn on location so your family knows where you are"? */
export function showLocationLine(p: { isElder: boolean; permission: LocationState | null }): boolean {
  return p.isElder && p.permission === 'denied';
}
