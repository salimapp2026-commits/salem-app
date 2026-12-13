// step33a, app + Rafiq side: band readings saved over Bluetooth never reach Rafiq (whatever
// the thresholds), and the reading tag says "Salem Band · beta".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_BLE_DEVICE_PREFIX, appendVitalRows, isAppBleReading } from '../supabase/functions/_shared/rafiq/vitalRows';
import { KIND, type Rows } from '../supabase/functions/_shared/rafiq/core';
import { BAND_QUALITY_MIN, bandTagKey } from '../native/src/lib/bandTag';

const empty = (): Rows => ({ t: [], kind: [], value: [], resting: [], quality: [] });
const row = (over: Partial<Parameters<typeof appendVitalRows>[1][number]>) => ({
  kind: 'heart_rate', value_numeric: 70, captured_at: '2026-12-03T08:00:00Z', is_resting: true, quality: 100, device_id: null, ...over,
});

describe('Rafiq never uses Bluetooth band readings', () => {
  it('skips them even at quality 100 (no threshold can let them in)', () => {
    const rows = empty();
    expect(appendVitalRows(rows, [row({ device_id: 'ble:abc', quality: 100 }), row({ device_id: 'ble:abc', quality: null })])).toBe(0);
    expect(rows.t).toHaveLength(0);
  });

  it('keeps every other reading exactly as before', () => {
    const rows = empty();
    expect(appendVitalRows(rows, [
      row({ device_id: 'SB-0001', quality: 59 }), // registered band: quality rules decide later, as before
      row({ device_id: null, quality: null, kind: 'steps', value_numeric: '120', is_resting: null }),
      row({ value_numeric: null }),                // no value: skipped, as before
    ])).toBe(2);
    expect(rows).toEqual({
      t: [Date.parse('2026-12-03T08:00:00Z') / 1000, Date.parse('2026-12-03T08:00:00Z') / 1000], kind: [KIND.heart_rate, KIND.steps], value: [70, 120],
      resting: [true, false], quality: [59, 255],
    });
  });

  it('the prefix is the one step33a stores (ble:<elder>)', () => {
    expect(APP_BLE_DEVICE_PREFIX).toBe('ble:');
    const sql = readFileSync(new URL('../supabase/migrations/20261203090000_step33a_band_ble.sql', import.meta.url), 'utf8');
    expect(sql).toContain("'ble:' || v_elder::text");
    expect(sql).toContain("coalesce(device_id, '') not like 'ble:%'");
    expect(isAppBleReading('ble:x')).toBe(true);
    expect(isAppBleReading('SB-1')).toBe(false);
    expect(isAppBleReading(null)).toBe(false);
  });

  it('rafiq-score reads device_id and goes through the filter', () => {
    const src = readFileSync(new URL('../supabase/functions/rafiq-score/index.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/\.select\('kind, value_numeric, captured_at, is_resting, quality, device_id'\)/);
    expect(src).toMatch(/appendVitalRows\(rows, /);
    expect(src).not.toMatch(/rows\.t\.push\(/); // no second path that bypasses the filter
  });
});

describe('the band reading tag', () => {
  it('below the threshold: "Salem Band · beta" (no more "weak signal")', () => {
    expect(BAND_QUALITY_MIN).toBe(60);
    expect(bandTagKey({ source: 'band', kind: 'heart_rate', quality: 59 })).toBe('band.betaTag');
    expect(bandTagKey({ source: 'band', kind: 'spo2', quality: null })).toBe('band.betaTag');
  });
  it('a good band reading says "Band"; anything else has no tag', () => {
    expect(bandTagKey({ source: 'band', kind: 'heart_rate', quality: 80 })).toBe('band.source');
    expect(bandTagKey({ source: 'band', kind: 'steps', quality: null })).toBe('band.source');
    expect(bandTagKey({ source: 'health_connect', kind: 'heart_rate', quality: 10 })).toBeNull();
    expect(bandTagKey(null)).toBeNull();
  });
  it('the words exist in both languages', () => {
    const i18n = readFileSync(new URL('../native/src/lib/i18n.ts', import.meta.url), 'utf8');
    expect(i18n).toContain("'band.betaTag': 'Salem Band · beta'");
    expect(i18n).toContain("'band.betaTag': 'باند سليم · تجريبي'");
  });
});
