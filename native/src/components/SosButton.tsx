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
  Text,
  View,
} from 'react-native';
import { AlarmClockPlusIcon } from '@/components/icons';
import { supabase } from '@/lib/supabase';
import { currentPosition } from '@/lib/currentPosition';
import { AMBULANCE_NUMBER, DIAL_AFTER_MAX_MS, ambulanceDialUrl, settledOrAfter } from '@/lib/emergency';
import { tf } from '@/lib/i18n';
import { useAuthStore } from '@/stores/authStore';
import { colors, radius, shadow, space, statType, textStyle, touch, type } from '@/theme/tokens';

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
          <View style={styles.sheet}>
            {!done ? (
              <>
                <Text style={styles.title}>Send an emergency alert?</Text>
                <Text style={styles.body}>
                  Everyone in the care circle will be notified immediately.
                </Text>
                {isElder ? (
                  <Text style={styles.body}>{tf('sos.ambulanceHint', { n: AMBULANCE_NUMBER })}</Text>
                ) : null}
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <View style={styles.row}>
                  <Pressable
                    onPress={() => !busy && close()}
                    style={[styles.action, styles.cancel]}
                  >
                    <Text style={styles.cancelLabel}>Cancel</Text>
                  </Pressable>
                  <Pressable onPress={fire} disabled={busy} style={[styles.action, styles.confirm]}>
                    {busy ? (
                      <ActivityIndicator color={colors.textInverse} />
                    ) : (
                      <Text style={styles.confirmLabel}>Confirm emergency</Text>
                    )}
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <Text style={styles.title}>Alert sent</Text>
                <Text style={styles.body}>
                  Your family has been notified. Help is on the way.
                </Text>
              </>
            )}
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
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: space.xl,
    gap: space.l,
  },
  title: { ...type.title, color: colors.textPrimary, textAlign: 'left' },
  body: { ...type.bodyLarge, color: colors.textSecondary, textAlign: 'left' },
  row: { flexDirection: 'row', gap: space.m, marginTop: space.m },
  action: {
    flex: 1,
    minHeight: touch.elderMin,
    borderRadius: radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancel: { backgroundColor: colors.surfaceMuted },
  cancelLabel: { ...type.subtitle, color: colors.textPrimary },
  confirm: { backgroundColor: colors.alertCritical },
  confirmLabel: { ...type.subtitle, color: colors.textInverse },
  error: { ...type.body, color: colors.alertCritical, textAlign: 'left' },
});
