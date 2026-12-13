// Salem Band BLE protocol (native/src/lib/bandBleProtocol.ts) — parsing, ACK, heart-rate pacing, duplicates.
import { describe, expect, it } from 'vitest';
import {
  ACK_B64, BAND_MTU, BAND_SERVICE, EventGate, b64ToText, hrToSave, parseEvent, parseLocation, parseStatus, parseVitals,
  rawText, reconnectDelayMs, stepsDelta, textToB64,
} from '../native/src/lib/bandBleProtocol';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');

describe('base64 and the fixed values', () => {
  it('matches Node for every length, and ACK is "QUNL"', () => {
    for (const s of ['', 'A', 'AC', 'ACK', '{"hr":72,"spo2":97}', '{"id":3,"type":"SOS","ago":12}']) {
      expect(textToB64(s)).toBe(Buffer.from(s).toString('base64'));
      expect(b64ToText(Buffer.from(s).toString('base64'))).toBe(s);
    }
    expect(ACK_B64).toBe('QUNL');
    expect(BAND_MTU).toBe(185);
    expect(BAND_SERVICE).toBe('5a1e0000-c0de-4b1a-9e57-2f6a8d3c1b00');
  });
});

describe('parsing', () => {
  it('vitals: hr null for the first ~12 s on skin is normal', () => {
    expect(parseVitals(b64({ hr: null, spo2: null, skin: 33.4, onSkin: 1, up: 5 }))).toEqual({ hr: null, spo2: null, skin: 33.4, onSkin: true, up: 5, steps: null });
    expect(parseVitals(b64({ hr: 70, onSkin: 1, steps: 1234 }))?.steps).toBe(1234);
    expect(parseVitals(b64({ hr: 70, onSkin: 1, steps: -1 }))?.steps).toBeNull();
    expect(parseVitals(b64({ hr: 72, onSkin: 0 }))?.onSkin).toBe(false);
    expect(parseVitals('not base64 json')).toBeNull();
  });
  it('events: SOS / FALL with optional ago (0.1.1) and position', () => {
    expect(parseEvent(b64({ id: 3, type: 'SOS' }))).toEqual({ id: 3, type: 'SOS', ago: 0, lat: null, lng: null });
    expect(parseEvent(b64({ id: 4, type: 'FALL', ago: 720, lat: 30.08, lng: 31.28 }))).toEqual({ id: 4, type: 'FALL', ago: 720, lat: 30.08, lng: 31.28 });
    expect(parseEvent(b64({ id: 5, type: 'SOS', ago: -3 }))?.ago).toBe(0);
    expect(parseEvent(b64({ id: 'x', type: 'SOS' }))).toBeNull();
    expect(parseEvent(b64({ id: 6, type: 'HELLO' }))).toBeNull();
  });
  it('location and status', () => {
    expect(parseLocation(b64({ lat: 30.08, lng: 31.28, sats: 7, age: 900 }))).toEqual({ lat: 30.08, lng: 31.28, sats: 7, age: 900 });
    expect(parseLocation(b64({ lat: 95, lng: 31 }))).toBeNull();
    expect(parseStatus(b64({ fw: '0.1.1', pox: 1 }))).toEqual({ fw: '0.1.1' });
  });
});

describe('heart rate: on skin, a real number, at most once a minute', () => {
  const v = (hr: number | null, onSkin = true) => ({ hr, spo2: null, skin: null, onSkin, up: null, steps: null });
  it('paces to one a minute', () => {
    expect(hrToSave(v(72), 0, 1_000)).toBe(72);
    expect(hrToSave(v(73), 1_000, 59_000)).toBeNull();
    expect(hrToSave(v(74), 1_000, 61_000)).toBe(74);
  });
  it('never off skin, never null', () => {
    expect(hrToSave(v(72, false), 0, 1_000)).toBeNull();
    expect(hrToSave(v(null), 0, 1_000)).toBeNull();
  });
});

describe('the band resends an event every 2 s until the ACK', () => {
  it('each id once per connection; a failed raise is retried; a new connection starts fresh', () => {
    const g = new EventGate();
    expect(g.take(3)).toBe(true);
    expect(g.take(3)).toBe(false);
    g.release(3);
    expect(g.take(3)).toBe(true);
    g.reset();
    expect(g.take(3)).toBe(true);
  });
  it('reconnect: 2 s, 4 s, 8 s … at most 30 s', () => {
    expect([0, 1, 2, 3, 4, 10].map(reconnectDelayMs)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });
});

describe('steps (firmware "steps" = total since the band started)', () => {
  it('counts only new steps; a band restart starts from its new total', () => {
    expect(stepsDelta(null, 500)).toBe(0); // first reading on a connection: nothing to compare
    expect(stepsDelta(500, 540)).toBe(40);
    expect(stepsDelta(540, 540)).toBe(0);
    expect(stepsDelta(540, 12)).toBe(12); // band restarted
    expect(stepsDelta(540, null)).toBe(0);
  });
  it('raw JSON for the debug view', () => {
    expect(rawText(b64({ hr: 72 }))).toBe('{"hr":72}');
    expect(rawText(null)).toBeNull();
  });
});

describe('a band SOS within 60 s of the last one that reached the family is merged', () => {
  it('merges inside 60 s, not after, not without a previous one', async () => {
    const { mergeBandSos, SOS_MERGE_MS } = await import('../native/src/lib/bandBleProtocol');
    expect(SOS_MERGE_MS).toBe(60_000);
    expect(mergeBandSos(null, 1_000)).toBe(false);
    expect(mergeBandSos(1_000, 30_000)).toBe(true);
    expect(mergeBandSos(1_000, 61_000)).toBe(false);
    expect(mergeBandSos(5_000, 1_000)).toBe(false); // clock went back: never swallow an SOS
  });
});
