/** Extra bottom space so a composer whose bottom edge is at `bottom` (window px)
 *  clears a keyboard starting at `keyboardTop`, given the pad already applied. */
export function nextPad(current: number, bottom: number, keyboardTop: number): number {
  return Math.max(0, Math.round(current + (bottom - keyboardTop)));
}

/** Android 15 (API 35) starts enforcing edge-to-edge; before that adjustResize works. */
export function needsPad(os: string, version: string | number): boolean {
  return os === 'android' && Number(version) >= 35;
}
