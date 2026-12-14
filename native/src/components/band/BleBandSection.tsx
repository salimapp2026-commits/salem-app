// Settings → Salem Band, Bluetooth part (elders, Android). Connect: a short explanation,
// Android's "Nearby devices" permission, a 10-second scan for bands advertising the Salem
// service, tap one to connect. Salem then reconnects by itself. Disconnect forgets it on
// this phone.
import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { connectBand, forgetBand, scanForBands, setFallDetection, stopScan, useBand, type BandConn } from '@/lib/bandBle';
import { confirm } from '@/lib/confirm';
import { formatTime, t, tf } from '@/lib/i18n';
import { colors, radius, space, touch, type } from '@/theme/tokens';

const CONN_KEY: Record<BandConn, string> = {
  idle: 'bandBle.notConnected',
  bt_off: 'bandBle.btOff',
  no_permission: 'bandBle.noPermission',
  connecting: 'bandBle.connecting',
  connected: 'bandBle.connected',
  disconnected: 'bandBle.reconnecting',
};

export function BleBandSection() {
  const { conn, deviceId, fw, lastHr, fallOn, debug } = useBand();
  const [scanning, setScanning] = useState(false);
  // Hidden debug view: tap the status line 5 times (founder, 2026-12-03).
  const [taps, setTaps] = useState(0);
  const showDebug = taps >= 5;
  const [found, setFound] = useState<{ id: string; name: string; rssi: number | null }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  if (Platform.OS !== 'android') return null;

  const scan = () => {
    Alert.alert(t('bandBle.permTitle'), t('bandBle.permBody'), [
      { text: t('common.back'), style: 'cancel' },
      {
        text: t('bandBle.continue'),
        onPress: async () => {
          setMsg(null);
          setFound([]);
          setScanning(true);
          const r = await scanForBands((d) => setFound((f) => [...f, d]));
          setScanning(false);
          if (r === 'bt_off') setMsg(t('bandBle.btOff'));
          else if (r === 'no_permission') setMsg(t('bandBle.noPermission'));
        },
      },
    ]);
  };

  const pick = async (id: string) => {
    stopScan();
    setScanning(false);
    setFound([]);
    const ok = await connectBand(id);
    setMsg(ok ? null : t('bandBle.connectFailed'));
  };

  const disconnect = () =>
    confirm({
      title: t('bandBle.disconnectTitle'),
      message: t('bandBle.disconnectBody'),
      confirmLabel: t('bandBle.disconnect'),
      cancelLabel: t('common.back'),
      destructive: true,
      onConfirm: () => void forgetBand(),
    });

  return (
    <View style={styles.wrap}>
      <Text style={styles.status} accessibilityLiveRegion="polite" onPress={() => setTaps((n) => n + 1)}>
        {t(CONN_KEY[conn])}
        {conn === 'connected' && fw ? ` · ${tf('bandBle.fw', { v: fw })}` : ''}
      </Text>
      {lastHr ? <Text style={styles.body}>{tf('bandBle.lastHr', { bpm: lastHr.bpm, time: formatTime(new Date(lastHr.at)) })}</Text> : null}

      {deviceId ? (
        <Button label={t('bandBle.disconnect')} variant="secondary" onPress={disconnect} />
      ) : (
        <Button label={scanning ? t('bandBle.searching') : t('bandBle.connect')} onPress={scan} loading={scanning} />
      )}

      {found.map((d) => (
        <Pressable key={d.id} onPress={() => void pick(d.id)} style={styles.found} accessibilityRole="button">
          <Text style={styles.foundName}>{d.name}</Text>
          <Text style={styles.body}>{t('bandBle.tapToConnect')}</Text>
        </Pressable>
      ))}
      {msg ? <Text style={styles.body}>{msg}</Text> : null}

      {deviceId ? (
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.status}>{t('bandBle.fallToggle')}</Text>
            <Text style={styles.body}>{t('bandBle.fallHelp')}</Text>
          </View>
          <Switch value={fallOn} onValueChange={(on) => void setFallDetection(on)} accessibilityLabel={t('bandBle.fallToggle')} />
        </View>
      ) : null}

      {showDebug ? (
        <View style={styles.debug}>
          <Text style={styles.debugTitle}>{t('bandBle.debugTitle')}</Text>
          {(['vitals', 'status', 'location', 'event'] as const).map((k) => (
            <Text key={k} style={styles.mono}>{`${k}: ${debug[k] ?? '—'}`}</Text>
          ))}
          <Text style={styles.mono}>{`at: ${debug.at ? formatTime(new Date(debug.at)) : '—'}`}</Text>
          <Text style={styles.body} onPress={() => setTaps(0)}>{t('bandBle.debugHide')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.s },
  status: { ...type.bodyLarge, color: colors.ink },
  body: { ...type.body, color: colors.inkMuted },
  found: {
    minHeight: touch.elderMin, justifyContent: 'center', paddingHorizontal: 16,
    borderRadius: radius.m, backgroundColor: colors.lavender,
  },
  foundName: { ...type.bodyLarge, color: colors.ink, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.s },
  rowText: { flex: 1, gap: 2 },
  debug: { gap: 4, padding: space.s, borderRadius: radius.s, backgroundColor: colors.lavender },
  debugTitle: { ...type.body, color: colors.ink, fontWeight: '700' },
  mono: { fontFamily: Platform.OS === 'android' ? 'monospace' : 'Menlo', fontSize: 12, color: colors.ink },
});
