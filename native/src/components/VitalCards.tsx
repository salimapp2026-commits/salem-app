// The three white stat cards (Figma "Metrics Row Scroll": HEART RATE / PRESSURE /
// ACTIVITY), shared by the elder and caregiver homes. Real readings only
// (lib/elderHome.ts elderStats): pressure is hidden without a real reading, no
// "Normal" judgement, no step goal.
import { Feather } from '@react-native-vector-icons/feather';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/Text';
import { ActivityIcon, CircleXIcon, HeartPulseIcon } from '@/components/icons';
import { type BandBadge, barHeights, type ElderStats } from '@/lib/elderHome';
import { formatClock, formatDate, formatNumber, t, tf } from '@/lib/i18n';
import { colors, radius, statType, textStyle } from '@/theme/tokens';

/** "4:03 PM" today (the frames' clock), the date otherwise — one short line. */
export function shortWhen(iso: string): string {
  return new Date(iso).toDateString() === new Date().toDateString() ? formatClock(iso) : formatDate(iso);
}

/** The band badge's words (lib/elderHome.ts bandBadge). */
export function bandLine(b: BandBadge): string {
  if (b.kind === 'connected') return t('eh.bandOn');
  if (b.kind === 'hc_sync') return tf('eh.lastSync', { time: shortWhen(b.at) });
  return t('eh.bandOff');
}

/** side: the row's padding at each edge (elder frame 13, caregiver frame 20).
 *  onHeartRate: the heart-rate card opens Heart Rate Trends; onActivity: the activity card, Activity Trends. stepGoal: "Goal: 4k steps"
 *  under the steps (caregiver frame 187:123) instead of "Steps today". */
// The cards are a third of the row: their big numbers and labels keep the frame's size
// (a number broken over two lines is harder to read than a smaller one).
export function VitalCards({ stats: s, side, onHeartRate, onActivity, stepGoal = false }: {
  stats: ElderStats | null; side: number; onHeartRate?: () => void; onActivity?: () => void; stepGoal?: boolean;
}) {
  // A third of the row each, as in the frames, measured from the row itself (the window
  // until the first layout); a hidden pressure card leaves the others that wide.
  const { width } = useWindowDimensions();
  const [rowW, setRowW] = useState<number | null>(null);
  // A tablet's row is wide enough for the cards there are to fill it.
  const row = rowW ?? Math.min(width, 480);
  const n = row > 500 ? 2 + (s?.pressure ? 1 : 0) + (s?.skinTemp ? 1 : 0) : 3;
  const w = Math.max(100, Math.floor((row - 2 * side - 12 * (n - 1)) / n * 10) / 10);
  return (
    <View style={[styles.row, { paddingStart: side, paddingEnd: side }]} onLayout={(e) => setRowW(e.nativeEvent.layout.width)}>
      <StatCard w={w} label={t('eh.hr')} icon={<HeartPulseIcon />} onPress={onHeartRate}>
        {s?.heartRate ? (
          <>
            <Text maxScale={1} style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{s.heartRate.bpm} bpm</Text>
            <View style={styles.bars}>
              {barHeights(s.heartRate.bars).map((h, i) => <View key={i} style={[styles.bar, { height: h }]} />)}
            </View>
          </>
        ) : <Text style={styles.hint}>{t('eh.noReading')}</Text>}
      </StatCard>
      {s?.pressure ? (
        <StatCard w={w} label={t('eh.bp')} icon={<ActivityIcon />}>
          <Text maxScale={1} style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{s.pressure.systolic}/{s.pressure.diastolic}</Text>
          <Text style={styles.hint} numberOfLines={1}>{tf('eh.measured', { time: shortWhen(s.pressure.at) })}</Text>
        </StatCard>
      ) : null}
      {s?.skinTemp ? (
        <StatCard w={w} label={t('eh.skin')} icon={<Feather name="thermometer" size={18} color={colors.accent} />}>
          <Text maxScale={1} style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{formatNumber(s.skinTemp.celsius)} °C</Text>
          {/* The frame's pill ("Normal" there): here it says the reading is a beta feature, never a verdict. */}
          <Text style={styles.pill} numberOfLines={1} accessibilityLabel={t('band.betaTag')}>{t('eh.beta')}</Text>
        </StatCard>
      ) : null}
      <StatCard w={w} label={t('eh.activity')} icon={<CircleXIcon />} onPress={onActivity}>
        {s?.steps !== null && s?.steps !== undefined ? (
          <>
            <Text maxScale={1} style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{formatNumber(s.steps)}</Text>
            <Text style={styles.hint}>{t(stepGoal ? 'eh.goal' : 'eh.stepsToday')}</Text>
          </>
        ) : <Text style={styles.hint}>{t('eh.noReading')}</Text>}
      </StatCard>
    </View>
  );
}

function StatCard({ label, icon, w, children, onPress }: { label: string; icon: ReactNode; w: number; children: ReactNode; onPress?: () => void }) {
  const body = (
    <>
      <View style={styles.titleRow}>
        <Text maxScale={1} style={styles.label} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{label}</Text>
        {icon}
      </View>
      {children}
    </>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, { width: w }, pressed && { opacity: 0.92 }]} accessibilityRole="button" accessibilityLabel={label}>
      {body}
    </Pressable>
  ) : <View style={[styles.card, { width: w }]}>{body}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12 },
  card: { minHeight: 97, backgroundColor: colors.surface, borderRadius: radius.stat, paddingVertical: 14, paddingHorizontal: 12, gap: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...textStyle(statType.label), color: colors.textMuted, flexShrink: 1 },
  value: { ...textStyle(statType.value), color: colors.textPrimary },
  hint: { ...textStyle(statType.hint), color: colors.textMuted },
  pill: { alignSelf: 'flex-start', ...textStyle({ size: 10, line: 12, weight: 700 }), color: colors.success, backgroundColor: '#ebf9f3', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  // 20 high as in the frames; the tallest bars (28) rise into the gap above, as drawn.
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 28, marginTop: -8 },
  bar: { width: 3, borderRadius: 1.5, backgroundColor: colors.accent },
});
