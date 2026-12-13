// Salem Band over Bluetooth — the smallest working connection (0.9.4, founder 2026-12-03):
// connect (MTU 185 first), reconnect by itself, band SOS → raise_band_alert → ACK, heart rate
// → band_hr_save once a minute. Elder phones only. Works while Salem is open or recently
// used; the background service comes in 0.9.5 (SALEM_PLAN 3.6b).
//
// Fall: only when the elder turned on "Fall detection (prototype)" (OFF by default): the
// "Are you OK?" screen (BleFallOverlay) with 30 s, then raise_band_alert('fall'). OFF: the
// FALL event is only acknowledged so the band stops resending.
// Steps: firmware adds "steps" (total since the band started) to VITALS; each minute's
// steps go to band_steps_save (step33b). Debug: the raw JSON of the last messages.
import { AppState, Linking, PermissionsAndroid, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BleManager, State, type Device, type Subscription } from 'react-native-ble-plx';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { currentPosition } from '@/lib/currentPosition';
import { ambulanceDialUrl } from '@/lib/emergency';
import {
  ACK_B64, BAND_CONTROL, BAND_EVENT, BAND_LOCATION, BAND_MTU, BAND_SERVICE, BAND_STATUS, BAND_VITALS,
  EventGate, hrToSave, mergeBandSos, parseEvent, parseLocation, parseStatus, parseVitals, rawText, reconnectDelayMs, stepsDelta,
  type BandEvent, type BandLocation,
} from '@/lib/bandBleProtocol';

const SAVED_KEY = 'salem.band.deviceId.v1';
const FALL_KEY = 'salem.band.fallDetection.v1';
export const FALL_SECONDS = 30;

export type PendingFall = { id: number; agoAtReceipt: number; receivedAt: number; alertId: string | null; state: 'ask' | 'busy' | 'sent' | 'ok' | 'failed' };
export type BandDebug = { vitals: string | null; status: string | null; location: string | null; event: string | null; at: number | null };

export type BandConn = 'idle' | 'bt_off' | 'no_permission' | 'connecting' | 'connected' | 'disconnected';

type BandState = {
  conn: BandConn;
  deviceId: string | null;
  fw: string | null;
  lastHr: { bpm: number; at: number } | null;
  lastSkin: { celsius: number; at: number } | null;
  lastSos: { at: number; ok: boolean } | null;
  fallOn: boolean;
  fall: PendingFall | null;
  debug: BandDebug;
  stepsToday: number;
};

const EMPTY_DEBUG: BandDebug = { vitals: null, status: null, location: null, event: null, at: null };
export const useBand = create<BandState>(() => ({
  conn: 'idle', deviceId: null, fw: null, lastHr: null, lastSkin: null, lastSos: null, fallOn: false, fall: null, debug: EMPTY_DEBUG, stepsToday: 0,
}));

let manager: BleManager | null = null;
const ble = () => (manager ??= new BleManager());

let subs: Subscription[] = [];
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let wanted = false; // a band is saved and the elder hasn't disconnected it
let lastHrSaved = 0;
let lastSkinSaved = 0;
let lastStepsTotal: number | null = null;
let stepsPending = 0; // steps since the last save
let lastStepsSaved = 0;
let lastSeen = 0; // any message from the band (VITALS every 2 s)
let watchdog: ReturnType<typeof setInterval> | null = null;
export const SILENT_MS = 15_000; // no message for this long = the band is gone
let lastLocation: (BandLocation & { at: number }) | null = null;
const gate = new EventGate();

const set = (p: Partial<BandState>) => useBand.setState(p);

// ------------------------------------------------------------------ permissions
/** Android 12+: Nearby devices (scan + connect). Android 11 and older: location (Android needs it to scan). */
export async function bandPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const perms = Platform.Version >= 31
    ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
    : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const r = await PermissionsAndroid.requestMultiple(perms);
  const ok = perms.every((p) => r[p] === PermissionsAndroid.RESULTS.GRANTED);
  if (!ok) set({ conn: 'no_permission' });
  return ok;
}

async function hasPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const perms = Platform.Version >= 31
    ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
    : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const r = await Promise.all(perms.map((p) => PermissionsAndroid.check(p)));
  return r.every(Boolean);
}

// ------------------------------------------------------------------ scan
/** Looks for bands advertising the Salem service for up to `ms`; calls onFound once per band. */
export async function scanForBands(onFound: (d: { id: string; name: string; rssi: number | null }) => void, ms = 10_000): Promise<'ok' | 'bt_off' | 'no_permission'> {
  if (!(await bandPermissions())) return 'no_permission';
  if ((await ble().state()) !== State.PoweredOn) {
    set({ conn: 'bt_off' });
    return 'bt_off';
  }
  const seen = new Set<string>();
  ble().startDeviceScan([BAND_SERVICE], { allowDuplicates: false }, (err, d) => {
    if (err || !d || seen.has(d.id)) return;
    seen.add(d.id);
    onFound({ id: d.id, name: d.name ?? d.localName ?? 'Salem Band', rssi: d.rssi ?? null });
  });
  await new Promise<void>((r) => setTimeout(r, ms));
  ble().stopDeviceScan();
  return 'ok';
}

export function stopScan() {
  manager?.stopDeviceScan();
}

// ------------------------------------------------------------------ connect
function clearSubs() {
  subs.forEach((s) => s.remove());
  subs = [];
}

function scheduleReconnect() {
  if (!wanted || reconnectTimer) return;
  const delay = reconnectDelayMs(attempt++);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    const id = useBand.getState().deviceId;
    if (wanted && id) void connectBand(id);
  }, delay);
}

/** Connects to (and remembers) a band. MTU 185 is requested as part of the connection, before anything else. */
export async function connectBand(deviceId: string): Promise<boolean> {
  wanted = true;
  set({ deviceId });
  await AsyncStorage.setItem(SAVED_KEY, deviceId).catch(() => {});
  if (!(await hasPermissions())) {
    set({ conn: 'no_permission' });
    return false;
  }
  if ((await ble().state()) !== State.PoweredOn) {
    set({ conn: 'bt_off' }); // onStateChange reconnects when Bluetooth comes back
    return false;
  }
  set({ conn: 'connecting' });
  clearSubs();
  try {
    await ble().cancelDeviceConnection(deviceId).catch(() => {});
    const d = await ble().connectToDevice(deviceId, { requestMTU: BAND_MTU, timeout: 15_000 });
    const mtu = (await d.requestMTU(BAND_MTU).catch(() => d)).mtu; // ask again: some phones ignore the connect option
    await d.discoverAllServicesAndCharacteristics();
    gate.reset();
    lastStepsTotal = null; // compare totals only within one connection
    attempt = 0;
    lastSeen = Date.now();
    subscribe(d);
    set({ conn: 'connected' });
    startWatchdog();
    if (mtu < 100) console.warn(`[band] MTU only ${mtu}: messages may be cut`);
    return true;
  } catch (e) {
    console.warn('[band] connect failed', e);
    set({ conn: 'disconnected' });
    scheduleReconnect();
    return false;
  }
}

function subscribe(d: Device) {
  subs.push(ble().onDeviceDisconnected(d.id, () => {
    clearSubs();
    set({ conn: 'disconnected' });
    scheduleReconnect();
  }));
  subs.push(d.monitorCharacteristicForService(BAND_SERVICE, BAND_VITALS, (err, c) => {
    if (err) return;
    lastSeen = Date.now();
    debugSet('vitals', c?.value);
    void onVitals(c?.value);
  }));
  subs.push(d.monitorCharacteristicForService(BAND_SERVICE, BAND_LOCATION, (err, c) => {
    if (!err) debugSet('location', c?.value);
    const l = err ? null : parseLocation(c?.value);
    if (l) lastLocation = { ...l, at: Date.now() };
  }));
  subs.push(d.monitorCharacteristicForService(BAND_SERVICE, BAND_STATUS, (err, c) => {
    if (!err) debugSet('status', c?.value);
    const s = err ? null : parseStatus(c?.value);
    if (s) lastSeen = Date.now();
    if (s?.fw) set({ fw: s.fw });
  }));
  subs.push(d.monitorCharacteristicForService(BAND_SERVICE, BAND_EVENT, (err, c) => {
    if (!err) debugSet('event', c?.value);
    const ev = err ? null : parseEvent(c?.value);
    if (ev) void onEvent(d, ev);
  }));
}

/** Some phones never report the disconnect (e.g. Bluetooth switched off): the band sends
 *  VITALS every 2 s, so silence for SILENT_MS means it is gone — say why, and reconnect. */
export async function checkBandAlive() {
  if (useBand.getState().conn !== 'connected') return;
  const btOn = (await ble().state().catch(() => State.Unknown)) === State.PoweredOn;
  if (btOn && Date.now() - lastSeen < SILENT_MS) return;
  clearSubs();
  const id = useBand.getState().deviceId;
  if (id) await ble().cancelDeviceConnection(id).catch(() => {});
  set({ conn: btOn ? 'disconnected' : 'bt_off' });
  if (btOn) scheduleReconnect(); // Bluetooth back on: onStateChange reconnects
}

function startWatchdog() {
  if (watchdog) return;
  watchdog = setInterval(() => void checkBandAlive(), 5_000);
}

function stopWatchdog() {
  if (watchdog) clearInterval(watchdog);
  watchdog = null;
}

/** The elder disconnects the band: forget it on this phone, stop reconnecting. */
export async function forgetBand() {
  wanted = false;
  stopWatchdog();
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  clearSubs();
  const id = useBand.getState().deviceId;
  if (id) await ble().cancelDeviceConnection(id).catch(() => {});
  await AsyncStorage.removeItem(SAVED_KEY).catch(() => {});
  set({ conn: 'idle', deviceId: null, fw: null });
}

// ------------------------------------------------------------------ data
function debugSet(k: 'vitals' | 'status' | 'location' | 'event', b64: string | null | undefined) {
  const txt = rawText(b64);
  if (txt !== null) set({ debug: { ...useBand.getState().debug, [k]: txt, at: Date.now() } });
}

async function onVitals(b64: string | null | undefined) {
  const now = Date.now();
  const v = parseVitals(b64);
  void onSteps(v?.steps ?? null, now);
  void onSkin(v, now);
  const bpm = hrToSave(v, lastHrSaved, now);
  if (bpm === null) return;
  lastHrSaved = now; // before the await: VITALS arrive every 2 s
  const { error } = await supabase.rpc('band_hr_save', { p_bpm: bpm, p_at: new Date(now).toISOString() });
  if (error) {
    lastHrSaved = 0; // try again on the next reading
    console.warn('[band] heart rate not saved', error.message);
    return;
  }
  set({ lastHr: { bpm, at: now } });
}

/** Skin temperature (step33c): on skin, a real number, at most once a minute. Beta. */
async function onSkin(v: ReturnType<typeof parseVitals>, now: number) {
  if (!v || !v.onSkin || v.skin === null || (lastSkinSaved > 0 && now - lastSkinSaved < 60_000)) return;
  const c = v.skin;
  lastSkinSaved = now;
  const { error } = await supabase.rpc('band_skin_save', { p_celsius: c, p_at: new Date(now).toISOString() });
  if (error) {
    lastSkinSaved = 0;
    console.warn('[band] skin temperature not saved', error.message);
    return;
  }
  set({ lastSkin: { celsius: c, at: now } });
}

/** Each minute's new steps go to band_steps_save (step33b); the Activity card sums them. */
async function onSteps(total: number | null, now: number) {
  if (total === null) return;
  stepsPending += stepsDelta(lastStepsTotal, total);
  lastStepsTotal = total;
  if (stepsPending <= 0 || (lastStepsSaved > 0 && now - lastStepsSaved < 60_000)) return;
  const n = stepsPending;
  stepsPending = 0;
  lastStepsSaved = now;
  const { error } = await supabase.rpc('band_steps_save', { p_steps: n, p_at: new Date(now).toISOString() });
  if (error) {
    stepsPending += n; // keep them for the next try
    lastStepsSaved = 0;
    console.warn('[band] steps not saved', error.message);
    return;
  }
  set({ stepsToday: useBand.getState().stepsToday + n });
}

async function ack(d: Device) {
  await d.writeCharacteristicWithResponseForService(BAND_SERVICE, BAND_CONTROL, ACK_B64);
}

async function onEvent(d: Device, ev: BandEvent) {
  if (!gate.take(ev.id)) return;
  if (ev.type === 'FALL') {
    // OFF (the default), or a fall already on screen: acknowledge so the band stops resending.
    const st = useBand.getState();
    if (st.fallOn && !st.fall) {
      set({ fall: { id: ev.id, agoAtReceipt: ev.ago, receivedAt: Date.now(), alertId: null, state: 'ask' } });
    }
    await ack(d).catch(() => gate.release(ev.id)); // ACK as soon as the screen is up
    return;
  }
  // A second band SOS within 60 s of one that reached the family: same emergency, no new push.
  const last = useBand.getState().lastSos;
  if (mergeBandSos(last?.ok ? last.at : null, Date.now())) {
    await ack(d).catch(() => gate.release(ev.id));
    return;
  }
  // SOS: exactly the in-app SOS — the family is alerted, the position added, the dialer offered.
  const { data, error } = await supabase.rpc('raise_band_alert', { p_kind: 'sos', p_ago_s: ev.ago, p_event_id: ev.id });
  if (error || !data) {
    console.warn('[band] SOS not raised', error?.message);
    set({ lastSos: { at: Date.now(), ok: false } });
    gate.release(ev.id); // no ACK: the band resends, the next one tries again
    return;
  }
  await ack(d).catch((e) => console.warn('[band] ACK failed', e)); // the server de-duplicates a resend
  set({ lastSos: { at: Date.now(), ok: true } });

  const alertId = (data as { id?: string }).id;
  if (alertId) void addLocation(alertId, ev);
  if (AppState.currentState === 'active') void Linking.openURL(ambulanceDialUrl()).catch(() => {});
}

/** The band's own fix if it has one (in the event, or a recent LOCATION), else the phone's. */
async function addLocation(alertId: string, ev: BandEvent) {
  let p: { lat: number; lon: number; accuracy_m: number | null } | null = null;
  if (ev.lat !== null && ev.lng !== null) p = { lat: ev.lat, lon: ev.lng, accuracy_m: null };
  else if (lastLocation && Date.now() - lastLocation.at < 120_000) p = { lat: lastLocation.lat, lon: lastLocation.lng, accuracy_m: null };
  else p = await currentPosition();
  if (!p) return;
  await supabase.rpc('add_sos_location', { p_alert_id: alertId, p_lat: p.lat, p_lon: p.lon, p_accuracy_m: p.accuracy_m });
}

// ------------------------------------------------------------------ fall
/** Settings → "Fall detection (prototype)". OFF by default (founder, 2026-12-03). */
export async function setFallDetection(on: boolean) {
  set({ fallOn: on });
  await AsyncStorage.setItem(FALL_KEY, on ? '1' : '0').catch(() => {});
}

/** "I'm OK": no alert. */
export function fallImOk() {
  const f = useBand.getState().fall;
  if (f && f.state === 'ask') set({ fall: { ...f, state: 'ok' } });
}

/** "Get help" now, or the 30 s ran out: a real fall alert, the same way as an SOS. */
export async function fallRaise() {
  const f = useBand.getState().fall;
  if (!f || f.state !== 'ask') return;
  set({ fall: { ...f, state: 'busy' } });
  const ago = f.agoAtReceipt + Math.round((Date.now() - f.receivedAt) / 1000);
  const { data, error } = await supabase.rpc('raise_band_alert', { p_kind: 'fall', p_ago_s: ago, p_event_id: f.id });
  if (error || !data) {
    console.warn('[band] fall alert not raised', error?.message);
    set({ fall: { ...f, state: 'failed' } });
    return;
  }
  const alertId = (data as { id?: string }).id ?? null;
  set({ fall: { ...f, state: 'sent', alertId } });
  if (alertId) void addLocation(alertId, { id: f.id, type: 'FALL', ago, lat: null, lng: null });
}

export function fallClose() {
  set({ fall: null });
}

// ------------------------------------------------------------------ start / stop
let started = false;
let stateSub: Subscription | null = null;
let appSub: { remove(): void } | null = null;

/** Called once for a signed-in elder: reconnects a saved band, and again when Bluetooth comes back. */
export async function startBand() {
  if (started || Platform.OS !== 'android') return;
  started = true;
  set({ fallOn: (await AsyncStorage.getItem(FALL_KEY).catch(() => null)) === '1' });
  const id = await AsyncStorage.getItem(SAVED_KEY).catch(() => null);
  if (id) {
    wanted = true;
    set({ deviceId: id });
  }
  stateSub = ble().onStateChange((s) => {
    if (s === State.PoweredOff) {
      clearSubs();
      set({ conn: 'bt_off' });
    }
    if (s === State.PoweredOn && wanted && useBand.getState().deviceId && useBand.getState().conn !== 'connected') {
      attempt = 0;
      void connectBand(useBand.getState().deviceId!);
    }
  }, true);
  appSub = AppState.addEventListener('change', (st) => {
    if (st === 'active') void checkBandAlive();
  });
  startWatchdog();
}

/** Sign-out: drop the connection and forget the band on this phone (the next account must
 *  not reconnect someone else's band). */
export async function stopBand() {
  started = false;
  wanted = false;
  stateSub?.remove();
  stateSub = null;
  appSub?.remove();
  appSub = null;
  stopWatchdog();
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  clearSubs();
  const id = useBand.getState().deviceId;
  if (id) await manager?.cancelDeviceConnection(id).catch(() => {});
  await AsyncStorage.removeItem(SAVED_KEY).catch(() => {});
  lastHrSaved = 0;
  lastSkinSaved = 0;
  lastStepsTotal = null;
  stepsPending = 0;
  set({ conn: 'idle', deviceId: null, fw: null, lastHr: null, lastSkin: null, lastSos: null, fall: null, debug: EMPTY_DEBUG, stepsToday: 0 });
}
