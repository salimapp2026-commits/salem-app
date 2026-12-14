// SOS button. Shows a confirmation modal before firing — accidental taps are
// common with elderly users so we never single-tap-launch an alert.
//
// Two shapes, same behaviour:
//   "fab"  — the floating circle on the elder home.
//   "pill" — the red header pill from the Figma dashboard/doctor screens.
//
// The elder's own SOS also opens the phone's dialer with the ambulance number
// typed in (lib/emergency.ts); the elder presses call. Caregivers and doctors
// only send the alert.
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from '@/components/Text';
import { AlarmClockPlusIcon } from '@/components/icons';
import { supabase } from '@/lib/supabase';
import { currentPosition } from '@/lib/currentPosition';
import { AMBULANCE_NUMBER, DIAL_AFTER_MAX_MS, ambulanceDialUrl, settledOrAfter } from '@/lib/emergency';
import { t, tf } from '@/lib/i18n';
import { Feather } from '@react-native-vector-icons/feather';
import { useAuthStore } from '@/stores/authStore';
import { colors, fontFor, radius, shadow, space, statType, textStyle, touch, type } from '@/theme/tokens';

export function SosButton({ variant = 'fab' }: { variant?: 'fab' | 'pill' }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isElder = useAuthStore((s) => s.role) === 'elder';
  // The dialer opens once per SOS: a retry after an error doesn't open it again.
  const dialed = useRef(false);

  const close = () => {
    setOpen(false);
    setDone(false);
    dialed.current = false;
  };

  const fire = async () => {
    setBusy(true);
    setError(null);
    // The SOS goes out first, never waiting for GPS. Promise.resolve runs the
    // request once (the Supabase builder sends again on every .then).
    const sos = Promise.resolve(supabase.rpc('raise_sos', {}));
    // Where the elder is, looked for now while Salem is still in front (only the
    // elder's own SOS; the server refuses anyone else's location).
    const pos = isElder ? currentPosition() : null;

    // The ambulance: open the dialer once the alert is out and the location had a
    // moment, but never later than DIAL_AFTER_MAX_MS. It opens even when the alert
    // failed (no network): the ambulance is reachable without the internet.
    if (isElder && !dialed.current) {
      dialed.current = true;
      void settledOrAfter(pos ? [sos, pos] : [sos], DIAL_AFTER_MAX_MS).then(() =>
        Linking.openURL(ambulanceDialUrl()).catch(() => {}),
      );
    }

    const { data, error: err } = await sos;
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    // Then, in the background, add the location to the alert.
    const alertId = (data as { id?: string } | null)?.id;
    if (alertId && pos) {
      void pos.then((p) => {
        if (!p) return;
        void supabase.rpc('add_sos_location', {
          p_alert_id: alertId,
          p_lat: p.lat,
          p_lon: p.lon,
          p_accuracy_m: p.accuracy_m,
        });
      });
    }
    setDone(true);
    // auto-close after a short confirmation
    setTimeout(close, 2500);
  };

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          variant === 'pill' ? styles.pill : styles.fab,
          pressed && { transform: [{ scale: 0.96 }], opacity: 0.92 },
        ]}
        accessibilityRole="button"
        accessibilityLabel="Emergency SOS"
      >
        {variant === 'pill' ? (
          <>
            <AlarmClockPlusIcon size={16} color={colors.textInverse} />
            <Text style={styles.pillLabel}>SOS</Text>
          </>
        ) : (
          <Text style={styles.fabLabel}>SOS</Text>
        )}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => !busy && !done && close()}
      >
        <View style={styles.backdrop}>
          {/* Figma "SOS confirmation dialog" (Dec 2026): rose card centred on a 50 % scrim. */}
          <View style={styles.dialog}>
            {!done ? (
              <Pressable
                onPress={() => !busy && close()}
                style={styles.closeBtn}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('sos.close')}
              >
                <Feather name="x" size={24} color={colors.ink} />
              </Pressable>
            ) : null}
            {/* "Warning and message": icon, then title and text, 16 apart. */}
            <View style={styles.warnAndMessage}>
              <View style={styles.warnIcon}>
                <Feather name={done ? 'check' : 'alert-triangle'} size={26} color={colors.danger} />
              </View>
              {!done ? (
                <View style={styles.message}>
                  <Text style={styles.title}>{t('sos.confirmTitle')}</Text>
                  <Text style={styles.body}>{t('sos.confirmBody')}</Text>
                  {isElder ? (
                    <Text style={styles.hint}>{tf('sos.ambulanceHint', { n: AMBULANCE_NUMBER })}</Text>
                  ) : null}
                  {error ? <Text style={styles.error}>{error}</Text> : null}
                </View>
              ) : (
                <View style={styles.message}>
                  <Text style={styles.title}>{t('sos.sentTitle')}</Text>
                  <Text style={styles.body}>{t('sos.sentBody')}</Text>
                </View>
              )}
            </View>
            {!done ? (
              <>
                <View style={styles.actions}>
                  <Pressable
                    onPress={fire}
                    disabled={busy}
                    hitSlop={6}
                    style={({ pressed }) => [styles.action, styles.confirm, pressed && { opacity: 0.9 }]}
                    accessibilityRole="button"
                  >
                    {busy ? (
                      <ActivityIndicator color={colors.textInverse} />
                    ) : (
                      <Text style={styles.confirmLabel}>{t('sos.confirmSend')}</Text>
                    )}
                  </Pressable>
                  <Pressable
                    onPress={() => !busy && close()}
                    hitSlop={6}
                    style={({ pressed }) => [styles.action, styles.cancel, pressed && { opacity: 0.9 }]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.cancelLabel}>{t('sos.cancel')}</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    bottom: space.xl,
    right: space.xl,
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.alertCritical,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.ambient,
  },
  fabLabel: { ...type.title, color: colors.textInverse, fontWeight: '900' },
  // Figma "Emergency SOS": #ef4444, fully rounded, 10/16 padding, gap 6, alarm-clock-plus 16, Inter 800 14/17.
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.alertCritical,
  },
  pillLabel: { ...textStyle(statType.sos), color: colors.textInverse },
  backdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.l,
  },
  // 345 wide, 24 padding, 24 gap, radius 24, shadow 0 12 32 #0a061c @ 22 %.
  dialog: {
    width: '100%',
    maxWidth: 345,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.dialog,
    padding: space.l,
    gap: space.l,
    alignItems: 'center',
    shadowColor: '#0a061c',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 32,
    elevation: 12,
  },
  closeBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.dangerMute,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  warnIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.dangerTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  warnAndMessage: { alignSelf: 'stretch', gap: 16, alignItems: 'center' },
  message: { alignSelf: 'stretch', gap: space.s, alignItems: 'center' },
  title: { fontFamily: fontFor(700), fontSize: 24, lineHeight: 30, letterSpacing: -0.45, color: colors.dangerInk, textAlign: 'center' },
  body: { fontFamily: fontFor(400), fontSize: 18, lineHeight: 25, color: colors.dialogInk, textAlign: 'center', maxWidth: 260 },
  hint: { fontFamily: fontFor(400), fontSize: 15, lineHeight: 21, color: colors.dialogInk, textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: 12 },
  // Measured on the frame: confirm 60 high, cancel 56, radius 12 (touch area ≥ 64 with hitSlop).
  action: {
    minHeight: 56,
    borderRadius: radius.noticeButton,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.m,
  },
  confirm: { backgroundColor: colors.danger, minHeight: 60 },
  confirmLabel: { fontFamily: fontFor(600), fontSize: 18, lineHeight: 24, color: colors.textInverse, textAlign: 'center' },
  cancel: { backgroundColor: colors.periwinkle, borderWidth: 1, borderColor: colors.inkMuted },
  cancelLabel: { fontFamily: fontFor(600), fontSize: 18, lineHeight: 24, color: colors.navyInk, textAlign: 'center' },
  error: { fontFamily: fontFor(400), fontSize: 15, color: colors.danger, textAlign: 'center' },
});
