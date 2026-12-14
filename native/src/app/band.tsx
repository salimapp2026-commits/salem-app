// The elder's own band screen (Figma "Band connected" 187:2528, "Band disconnected"
// 187:2601, "Band reconnect" 187:2683).
//
//   /band            connected  → success card (orbit, "✓ connected successfully", battery)
//                                  + permissions card (Bluetooth · Location · Notifications)
//                    disconnected → amber status card (last sync, how long without readings;
//                                  tap → reconnect steps) + last saved readings + permissions
//                    no band     → the Settings pairing section (Bluetooth scan) under the title
//   /band/reconnect  Open Bluetooth · four steps · Sync (connects to the remembered band)
//
// Connected = the band is talking to this phone over Bluetooth now, or the server got its
// data in the last 15 minutes. The permission rows show the phone's real permissions:
// turning one on asks Android; Android only lets the user turn one off in its settings.
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { Feather } from '@react-native-vector-icons/feather';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FrameHeader } from '@/components/FrameHeader';
import { RoleTabBar } from '@/components/dashboard';
import { BleBandSection } from '@/components/band/BleBandSection';
import { syncState, useBandStatus } from '@/lib/band';
import { bandPermissions, connectBand, useBand } from '@/lib/bandBle';
import { askLocationPermission } from '@/lib/currentPosition';
import { formatClock, t, tf } from '@/lib/i18n';
import { pushPermission, requestPushPermission } from '@/lib/oneSignal';
import { supabase } from '@/lib/supabase';
import { useRouter } from '@/navigation/router';
import { useAuthStore } from '@/stores/authStore';
import { colors, fontFor } from '@/theme/tokens';

type Perms = { bluetooth: boolean; location: boolean; notifications: boolean };

async function readPerms(): Promise<Perms> {
  const P = PermissionsAndroid.PERMISSIONS;
  const check = (p: string) => PermissionsAndroid.check(p as never).catch(() => false);
  const bt = (Platform.Version as number) >= 31 ? [P.BLUETOOTH_SCAN, P.BLUETOOTH_CONNECT] : [P.ACCESS_FINE_LOCATION];
  const [btOk, fine, coarse, push] = await Promise.all([
    Promise.all(bt.map(check)).then((r) => r.every(Boolean)),
    check(P.ACCESS_FINE_LOCATION), check(P.ACCESS_COARSE_LOCATION),
    pushPermission(),
  ]);
  return { bluetooth: btOk, location: fine || coarse, notifications: push === true };
}

/** The phone's permissions, read again whenever Salem comes back to the front (e.g. from settings). */
function usePerms() {
  const [perms, setPerms] = useState<Perms | null>(null);
  const refresh = useCallback(() => void readPerms().then(setPerms), []);
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    return () => sub.remove();
  }, [refresh]);
  return { perms, refresh };
}

function openPhoneSettings() {
  Alert.alert(t('yb.permOffTitle'), t('yb.permOffBody'), [
    { text: t('link.cancel'), style: 'cancel' },
    { text: t('yb.openSettings'), onPress: () => void Linking.openSettings() },
  ]);
}

/** "25 minutes" / "3 hours" / "2 days". */
function longAgo(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 90) return tf('yb.min', { n: min });
  const h = Math.round(min / 60);
  return h < 36 ? tf('yb.hours', { n: h }) : tf('yb.days', { n: Math.round(h / 24) });
}

type Latest = { value_numeric: number; captured_at: string } | null;

function useLatest(elderId: string | undefined, kind: 'heart_rate' | 'spo2') {
  return useQuery<Latest>({
    queryKey: ['band-latest', elderId, kind],
    enabled: !!elderId,
    queryFn: async () => {
      const { data } = await supabase.from('vitals').select('value_numeric, captured_at')
        .eq('elder_id', elderId!).eq('kind', kind).order('captured_at', { ascending: false }).limit(1).maybeSingle();
      return (data as Latest) ?? null;
    },
  });
}

export default function BandScreen() {
  const router = useRouter();
  const me = useAuthStore((s) => s.user?.id);
  const { conn, deviceId } = useBand();
  const status = useBandStatus(me);
  const s = status.data?.paired ? status.data : null;
  const hr = useLatest(me, 'heart_rate');
  const ox = useLatest(me, 'spo2');
  const { perms, refresh } = usePerms();

  const connected = conn === 'connected' || (!!s && syncState(s) === 'fresh');
  const known = !!deviceId || !!s;
  const lastMs = [s?.last_record_at, s?.last_upload_at, hr.data?.captured_at, ox.data?.captured_at]
    .filter(Boolean).map((x) => new Date(x!).getTime()).reduce((a, b) => Math.max(a, b), 0) || null;

  const permRow = {
    bluetooth: (
      <PermRow key="bt" icon="bluetooth" label={t('yb.bluetooth')}
        right={perms?.bluetooth
          ? <Text style={styles.allowed}>{t('yb.allowed')}</Text>
          : <Pressable onPress={() => void bandPermissions().then(refresh)} accessibilityRole="button"><Text style={styles.allowed}>{t('yb.notAllowed')}</Text></Pressable>} />
    ),
    location: (
      <PermRow key="loc" icon="map-pin" label={t('yb.location')}
        right={<Toggle value={!!perms?.location} label={t('yb.location')}
          onChange={(on) => (on ? void askLocationPermission().then(refresh) : openPhoneSettings())} />} />
    ),
    notifications: (
      <PermRow key="push" icon="bell" label={t('yb.notifications')}
        right={<Toggle value={!!perms?.notifications} label={t('yb.notifications')}
          onChange={(on) => (on && me ? void requestPushPermission(me).then(refresh) : openPhoneSettings())} />} />
    ),
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <FrameHeader size="large" back="round" />
        <Text style={styles.title} accessibilityRole="header">{t('yb.title')}</Text>

        {connected ? (
          <>
            <View style={styles.success}>
              <View style={styles.orbit}><Feather name="watch" size={56} color={NAVY} /></View>
              <View style={styles.okBadge}><Text style={styles.okBadgeText}>{t('yb.connectedOk')}</Text></View>
              <Text style={styles.successTitle}>{t('yb.letsStart')}</Text>
              {s?.battery_pct != null ? <Text style={styles.successSub}>{tf('yb.battery', { n: s.battery_pct })}</Text> : null}
            </View>
            <Text style={[styles.section, { marginTop: 32 }]}>{t('yb.permissions')}</Text>
            <View style={styles.permCard}>{[permRow.bluetooth, permRow.location, permRow.notifications]}</View>
          </>
        ) : known ? (
          <>
            <Pressable onPress={() => router.push('/band/reconnect')} accessibilityRole="button" accessibilityHint={t('yb.tapReconnect')}
              style={({ pressed }) => [styles.offCard, pressed && styles.pressed]}>
              <Feather name="watch" size={40} color={AMBER} style={styles.offIcon} />
              <View style={styles.offBadge}><Text style={styles.offBadgeText}>{t('yb.disconnected')}</Text></View>
              <Text style={styles.offTitle}>{lastMs ? tf('yb.lastSync', { time: formatClock(lastMs) }) : t('yb.neverSynced')}</Text>
              {lastMs ? (
                <Text style={styles.offBody}>{tf('yb.quietFor', { now: formatClock(Date.now()), ago: longAgo(Date.now() - lastMs) })}</Text>
              ) : null}
            </Pressable>

            <View style={styles.saved}>
              <Text style={styles.savedTitle}>{t('yb.saved')}</Text>
              <View style={styles.savedRow}>
                <View style={styles.savedCol}>
                  <Text style={styles.savedValue}>{hr.data ? `${Math.round(hr.data.value_numeric)} bpm` : '—'}</Text>
                  <Text style={styles.savedLabel}>{tf('yb.hrAt', { time: hr.data ? formatClock(new Date(hr.data.captured_at).getTime()) : '—' })}</Text>
                </View>
                <View style={styles.savedCol}>
                  <Text style={styles.savedValue}>{ox.data ? `${Math.round(ox.data.value_numeric)}%` : '—'}</Text>
                  <Text style={styles.savedLabel}>{tf('yb.oxAt', { time: ox.data ? formatClock(new Date(ox.data.captured_at).getTime()) : '—' })}</Text>
                </View>
              </View>
              <Text style={styles.savedBattery}>{s?.battery_pct != null ? tf('yb.batteryLast', { n: s.battery_pct }) : t('yb.batteryUnknown')}</Text>
            </View>

            <Text style={[styles.section, { marginTop: 23, marginLeft: 29 }]}>{t('yb.permissions')}</Text>
            <View style={[styles.permCard, { marginLeft: 15, marginRight: 13, marginTop: 0 }]}>{[permRow.bluetooth, permRow.notifications, permRow.location]}</View>
          </>
        ) : (
          <View style={styles.setup}>{Platform.OS === 'android' ? <BleBandSection /> : <Text style={styles.permLabel}>{t('band.pairOnPhone')}</Text>}</View>
        )}
      </ScrollView>
      <RoleTabBar active="home" />
    </SafeAreaView>
  );
}

export function BandReconnectScreen() {
  const router = useRouter();
  const me = useAuthStore((s) => s.user?.id);
  const { deviceId, conn } = useBand();
  const status = useBandStatus(me);
  const model = (status.data?.paired && status.data.model) || 'Salem Band S1';
  const [busy, setBusy] = useState(false);

  const openBluetooth = () => {
    if (Platform.OS === 'android') void Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS').catch(() => Linking.openSettings());
    else void Linking.openSettings();
  };

  const sync = async () => {
    if (!deviceId) {
      Alert.alert(t('yb.title'), t('br.noBand'), [
        { text: t('link.cancel'), style: 'cancel' },
        { text: t('yb.openSettings'), onPress: () => router.push('/settings') },
      ]);
      return;
    }
    setBusy(true);
    const ok = await connectBand(deviceId).catch(() => false);
    setBusy(false);
    if (ok) router.replace('/band');
    else Alert.alert(t('yb.title'), t('br.failed'));
  };

  const working = busy || conn === 'connecting';
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <FrameHeader size="large" back="round" />
        <View style={styles.rcHead}>
          <Text style={styles.rcTitle} accessibilityRole="header">{t('br.title')}</Text>
          <Text style={styles.rcSub}>{tf('br.sub', { model })}</Text>
        </View>
        <View style={styles.rcBody}>
          <Pressable onPress={openBluetooth} accessibilityRole="button" style={({ pressed }) => [styles.rcBt, pressed && styles.pressed]}>
            <Text style={styles.rcBtText}>{t('br.openBt')}</Text>
          </Pressable>
          <Text style={styles.rcFour}>{t('br.four')}</Text>
          <View style={styles.rcCard}>
            <Step icon="watch" title={t('br.s1')} sub={t('br.s1sub')} tag={t('br.s1tag')} />
            <View style={styles.divider} />
            <Step icon="bluetooth" title={t('br.s2')} sub={t('br.s2sub')} small />
            <View style={styles.divider} />
            <Step icon="battery-charging" title={t('br.s3')} sub={t('br.s3sub')} tag={t('br.s3tag')} />
            <View style={styles.divider} />
            <Step icon="refresh-cw" title={t('br.s4')} sub={t('br.s4sub')} tag={t('br.s4tag')} />
          </View>
          <Pressable onPress={() => void sync()} disabled={working} accessibilityRole="button"
            style={({ pressed }) => [styles.rcSync, (pressed || working) && styles.pressed]}>
            <Text style={styles.rcSyncText}>{working ? t('br.syncing') : t('br.sync')}</Text>
            <Feather name="refresh-cw" size={24} color={colors.surface} />
          </Pressable>
        </View>
      </ScrollView>
      <RoleTabBar active="home" />
    </SafeAreaView>
  );
}

function PermRow({ icon, label, right }: { icon: React.ComponentProps<typeof Feather>['name']; label: string; right: React.ReactNode }) {
  return (
    <View style={styles.permRow}>
      <View style={styles.permIcon}><Feather name={icon} size={18} color={NAVY} /></View>
      <Text style={styles.permLabel}>{label}</Text>
      {right}
    </View>
  );
}

/** The frame's 48 × 28 pill switch (Android's own switch looks different). */
function Toggle({ value, onChange, label }: { value: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <Pressable onPress={() => onChange(!value)} hitSlop={10} accessibilityRole="switch" accessibilityLabel={label}
      accessibilityState={{ checked: value }} aria-checked={value} style={[styles.toggle, !value && styles.toggleOff]}>
      <View style={[styles.thumb, value ? { alignSelf: 'flex-end' } : { alignSelf: 'flex-start' }]} />
    </Pressable>
  );
}

function Step({ icon, title, sub, tag, small }: { icon: React.ComponentProps<typeof Feather>['name']; title: string; sub: string; tag?: string; small?: boolean }) {
  return (
    <View style={styles.permRow}>
      <View style={styles.permIcon}><Feather name={icon} size={18} color={NAVY} /></View>
      <View style={styles.stepText}>
        <Text style={styles.stepTitle}>{title}</Text>
        <Text style={[styles.stepSub, small && { fontSize: 12 }]}>{sub}</Text>
      </View>
      {tag ? <Text style={styles.stepTag}>{tag}</Text> : null}
    </View>
  );
}

const BRAND = '#261cc1';
const NAVY = '#1a237e';
const AMBER = '#895410';
const INK = '#20243c';

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BRAND },
  content: { paddingBottom: 24 },
  pressed: { opacity: 0.85 },
  // "Your Band": Noto Sans Arabic Black 32/1.65, centred, middle at y 155.5.
  title: { marginTop: 4, fontFamily: fontFor(900), fontSize: 32, lineHeight: 53, color: colors.textInverse, textAlign: 'center' },
  // Pairing success #eaf4ff r28 p28 gap16 at (19, 191) w354 h301.
  success: { marginTop: 1, marginLeft: 19, marginRight: 20, minHeight: 301, overflow: 'hidden', backgroundColor: '#eaf4ff', borderRadius: 28, padding: 28, gap: 16, alignItems: 'center' },
  orbit: { width: 136, height: 136, borderRadius: 68, borderWidth: 2, borderColor: '#4c8dff', backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  okBadge: { backgroundColor: '#eaf5f0', borderRadius: 100, paddingHorizontal: 12, paddingVertical: 4 },
  okBadgeText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: '#176b56' },
  successTitle: { fontFamily: fontFor(700), fontSize: 20, lineHeight: 33, color: INK, textAlign: 'center' },
  successSub: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 23, color: '#62677c', textAlign: 'center' },
  // "permissions" Black 24/1.65 white.
  section: { marginLeft: 37, fontFamily: fontFor(900), fontSize: 24, lineHeight: 40, color: colors.textInverse, textAlign: 'left' },
  // Information card white r24 p20 gap12 w365.
  permCard: { marginTop: 9, marginLeft: 10, marginRight: 18, backgroundColor: colors.surface, borderRadius: 24, padding: 20, gap: 12 },
  permRow: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14 },
  permIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#eef0fb', alignItems: 'center', justifyContent: 'center' },
  permLabel: { flex: 1, fontFamily: fontFor(600), fontSize: 17, lineHeight: 28, color: INK, textAlign: 'left' },
  toggle: { width: 48, height: 28, borderRadius: 14, backgroundColor: BRAND, padding: 3, justifyContent: 'center' },
  toggleOff: { backgroundColor: '#c9ccdc' },
  thumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surface },
  allowed: { fontFamily: fontFor(400), fontSize: 13, color: BRAND },
  // Disconnected status #fff4df r28 p24 gap16 at (27, 188) w341.
  offCard: { marginTop: -2, marginLeft: 27, marginRight: 25, backgroundColor: '#fff4df', borderRadius: 28, padding: 24, gap: 16, alignItems: 'center' },
  offIcon: { marginVertical: 8 },
  offBadge: { borderRadius: 100, paddingHorizontal: 12, paddingVertical: 4 },
  offBadgeText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: AMBER },
  offTitle: { fontFamily: fontFor(700), fontSize: 21, lineHeight: 35, color: '#151934', textAlign: 'center' },
  offBody: { fontFamily: fontFor(400), fontSize: 16, lineHeight: 26, color: '#4c5671', textAlign: 'center' },
  // Last saved readings: white r16 p20 gap12 at (27, 503) w345.
  saved: { marginTop: 23, marginLeft: 27, marginRight: 21, minHeight: 218, backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 },
  savedTitle: { fontFamily: fontFor(700), fontSize: 19, lineHeight: 31, color: '#151934', textAlign: 'left' },
  savedRow: { flexDirection: 'row', gap: 14 },
  savedCol: { flex: 1 },
  savedValue: { fontFamily: fontFor(600), fontSize: 27, lineHeight: 45, color: '#4c5671', textAlign: 'center' },
  savedLabel: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: '#4c5671', textAlign: 'center' },
  savedBattery: { fontFamily: fontFor(400), fontSize: 12, lineHeight: 20, color: AMBER, textAlign: 'left' },
  setup: { marginTop: 16, marginHorizontal: 16, backgroundColor: colors.surface, borderRadius: 24, padding: 20 },
  // Reconnect heading at (-2, 107) w377 px24 pt18 pb20 gap12; content at (-7, 213) w406 px24 gap18.
  rcHead: { marginTop: -8, marginLeft: -2, marginRight: 18, paddingHorizontal: 24, paddingBottom: 8, gap: 12 },
  rcTitle: { fontFamily: fontFor(700), fontSize: 28, lineHeight: 45, color: colors.textInverse, textAlign: 'left' },
  rcSub: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 23, color: colors.textInverse, textAlign: 'left' },
  rcBody: { marginLeft: -7, marginRight: -6, paddingHorizontal: 24, gap: 18 },
  rcBt: { minHeight: 60, borderRadius: 16, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10 },
  rcBtText: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27, color: NAVY },
  rcFour: { fontFamily: fontFor(700), fontSize: 22, lineHeight: 36, color: colors.textInverse, textAlign: 'left' },
  rcCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 },
  divider: { height: 1, backgroundColor: '#e3e5ee' },
  stepText: { flex: 1, gap: 2 },
  stepTitle: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 28, color: '#151934', textAlign: 'left' },
  stepSub: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: '#4c5671', textAlign: 'left' },
  stepTag: { fontFamily: fontFor(400), fontSize: 13, color: NAVY },
  rcSync: { minHeight: 72, borderRadius: 16, backgroundColor: NAVY, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 18, paddingVertical: 10 },
  rcSyncText: { fontFamily: fontFor(600), fontSize: 21, lineHeight: 34, color: colors.surface },
});
