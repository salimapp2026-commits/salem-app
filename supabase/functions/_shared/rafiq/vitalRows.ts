// Vitals rows → Rafiq's column arrays (used by rafiq-score's readVitals).
//
// step33a (founder, 2026-12-03): band readings the phone saved over Bluetooth carry
// device_id 'ble:<elder>'. The wrist sensor isn't validated yet, so Rafiq must never use
// them — whatever min_quality or band_quality_min are set to. They are skipped here,
// before any quality rule; quality 59 on those rows is only a second guard.
import { KIND, type Rows } from './core.ts';

export const APP_BLE_DEVICE_PREFIX = 'ble:';

export type VitalRow = {
  kind: string;
  value_numeric: number | string | null;
  captured_at: string;
  is_resting: boolean | null;
  quality: number | null;
  device_id?: string | null;
};

/** A reading the Salem app saved from the band over Bluetooth (beta: never for Rafiq / Trend Watch). */
export function isAppBleReading(deviceId: string | null | undefined): boolean {
  return typeof deviceId === 'string' && deviceId.startsWith(APP_BLE_DEVICE_PREFIX);
}

/** Appends the rows Rafiq may use to `rows`; returns how many were added. */
export function appendVitalRows(rows: Rows, data: VitalRow[]): number {
  const codes: Record<string, number> = KIND;
  let added = 0;
  for (const r of data) {
    if (r.value_numeric === null || isAppBleReading(r.device_id)) continue;
    const code = codes[r.kind];
    if (code === undefined) continue;
    rows.t.push(Math.floor(Date.parse(r.captured_at) / 1000));
    rows.kind.push(code);
    rows.value.push(Number(r.value_numeric));
    rows.resting.push(r.is_resting === true);
    rows.quality.push(r.quality === null ? 255 : r.quality); // NULL = not applicable
    added++;
  }
  return added;
}
