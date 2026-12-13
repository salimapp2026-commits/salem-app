// Salem Band BLE protocol (firmware 0.1.x, founder's spec 2026-12-03) — pure, so it is
// tested without a phone. All values are UTF-8 JSON; react-native-ble-plx hands them over
// as base64.

const SUFFIX = '-c0de-4b1a-9e57-2f6a8d3c1b00';
export const BAND_SERVICE = `5a1e0000${SUFFIX}`;
export const BAND_VITALS = `5a1e0001${SUFFIX}`; // read + notify, every 2 s
export const BAND_LOCATION = `5a1e0002${SUFFIX}`; // read + notify, every 10 s with a GPS fix
export const BAND_EVENT = `5a1e0003${SUFFIX}`; // read + notify: SOS / FALL, resent every 2 s until ACK
export const BAND_STATUS = `5a1e0004${SUFFIX}`; // read + notify, every 10 s
export const BAND_CONTROL = `5a1e0005${SUFFIX}`; // write "ACK"
export const BAND_MTU = 185; // without it every message is cut at 20 bytes
export const HR_SAVE_EVERY_MS = 60_000;

export type BandVitals = { hr: number | null; spo2: number | null; skin: number | null; onSkin: boolean; up: number | null; steps: number | null };
export type BandEvent = { id: number; type: 'SOS' | 'FALL'; ago: number; lat: number | null; lng: number | null };
export type BandLocation = { lat: number; lng: number; sats: number | null; age: number | null };
export type BandStatusMsg = { fw: string | null };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// base64 <-> text. The band sends plain ASCII JSON, so one byte = one character; written
// here so nothing depends on a global atob/btoa being present.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function b64ToText(b64: string): string {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  let out = '';
  let bits = 0;
  let n = 0;
  for (const ch of clean) {
    bits = (bits << 6) | B64.indexOf(ch);
    n += 6;
    if (n >= 8) {
      n -= 8;
      out += String.fromCharCode((bits >> n) & 0xff);
    }
  }
  return out;
}

export function textToB64(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i) & 0xff;
    const b = i + 1 < text.length ? text.charCodeAt(i + 1) & 0xff : 0;
    const c = i + 2 < text.length ? text.charCodeAt(i + 2) & 0xff : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < text.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < text.length ? B64[c & 63] : '=';
  }
  return out;
}

function json(b64: string | null | undefined): Record<string, unknown> | null {
  if (!b64) return null;
  try {
    const o = JSON.parse(b64ToText(b64)) as unknown;
    return o && typeof o === 'object' ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseVitals(b64: string | null | undefined): BandVitals | null {
  const o = json(b64);
  if (!o) return null;
  const steps = num(o.steps);
  return { hr: num(o.hr), spo2: num(o.spo2), skin: num(o.skin), onSkin: o.onSkin === 1 || o.onSkin === true, up: num(o.up),
           steps: steps !== null && steps >= 0 ? Math.floor(steps) : null };
}

/** null for anything that isn't a well-formed SOS / FALL. "ago" is optional (firmware 0.1.1+): seconds since the press. */
export function parseEvent(b64: string | null | undefined): BandEvent | null {
  const o = json(b64);
  if (!o || (o.type !== 'SOS' && o.type !== 'FALL')) return null;
  const id = num(o.id);
  if (id === null || !Number.isInteger(id) || id < 0) return null;
  const ago = num(o.ago);
  return { id, type: o.type, ago: ago !== null && ago > 0 ? Math.floor(ago) : 0, lat: num(o.lat), lng: num(o.lng) };
}

export function parseLocation(b64: string | null | undefined): BandLocation | null {
  const o = json(b64);
  const lat = num(o?.lat);
  const lng = num(o?.lng);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng, sats: num(o?.sats), age: num(o?.age) };
}

export function parseStatus(b64: string | null | undefined): BandStatusMsg | null {
  const o = json(b64);
  return o ? { fw: typeof o.fw === 'string' ? o.fw : null } : null;
}

export const ACK_B64 = textToB64('ACK');

/** Save a heart rate now? Only on skin, only a real number, at most once a minute. */
export function hrToSave(v: BandVitals | null, lastSavedMs: number, nowMs: number): number | null {
  if (!v || !v.onSkin || v.hr === null) return null;
  if (lastSavedMs > 0 && nowMs - lastSavedMs < HR_SAVE_EVERY_MS) return null;
  return v.hr;
}

/** The band resends an event every 2 s until the ACK; handle each id once per connection. */
export class EventGate {
  private seen = new Set<number>();
  /** True the first time an id arrives on this connection. */
  take(id: number): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }
  /** Raising failed: let the next resend try again. */
  release(id: number) {
    this.seen.delete(id);
  }
  /** New connection (the band may have restarted and reused ids): start fresh. */
  reset() {
    this.seen.clear();
  }
}

/** The raw JSON a message carried, for the hidden debug view. */
export function rawText(b64: string | null | undefined): string | null {
  if (!b64) return null;
  try {
    return b64ToText(b64);
  } catch {
    return null;
  }
}

/** Steps since the last reading. "steps" (firmware, founder 2026-12-03) is the band's total
 *  since it started; a smaller total means the band restarted, so the new total is all new. */
export function stepsDelta(prevTotal: number | null, total: number | null): number {
  if (total === null) return 0;
  if (prevTotal === null) return 0; // first reading on this connection: nothing to compare
  return total >= prevTotal ? total - prevTotal : total;
}

/** A band SOS within this long of the last one that reached the family is merged into it
 *  (founder, 2026-12-03: protection against a bouncing button). The in-app SOS isn't affected. */
export const SOS_MERGE_MS = 60_000;

export function mergeBandSos(lastOkAt: number | null, nowMs: number): boolean {
  return lastOkAt !== null && nowMs - lastOkAt >= 0 && nowMs - lastOkAt < SOS_MERGE_MS;
}

/** Reconnect delay: 2 s, 4 s, 8 s … at most 30 s. */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 2_000 * 2 ** Math.max(0, attempt));
}
