// Heart rate trends — Figma "HeartRateTrendsScreen" (187:429 caregiver, 187:310 elder),
// one screen with a role mode. Today / Week / Month; the last reading with its device;
// the line of the period (bucket averages, real readings only); lowest / highest; the
// "look at the trend" card; where the readings come from, whether there are gaps, and
// that they are shared; "Share summary with Dr" types a summary into the doctor chat (the
// person still presses Send). Readings: `vitals` kind heart_rate, protected by RLS.
// Rafiq never diagnoses; this screen only shows numbers and their times.
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { useQuery } from '@tanstack/react-query';
import Svg, { Line, Polyline } from 'react-native-svg';
import { Feather } from '@react-native-vector-icons/feather';
import { FieldScreen, RoleTabBar } from '@/components/dashboard';
import { SosButton } from '@/components/SosButton';
import { supabase } from '@/lib/supabase';
import { CONNECTED_MS, GAP_MS, type HrRow, type Range, type StepSummary, rangeStart, summarize, summarizeSteps } from '@/lib/heartRate';
import { circleDoctor } from '@/lib/medicines';
import { openConversationWith } from '@/lib/messages';
import { formatClock, formatNumber, isolate, t, tf } from '@/lib/i18n';
import { useLocalSearchParams, useRouter } from '@/navigation/router';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { colors, fontFor } from '@/theme/tokens';

const NAVY = '#1a237e';
const SLATE = '#4c5671';
const INK = '#151934';
const PLOT_W = 330;   // on a narrow phone the plot stays inside its card
const PLOT_H = 160;

const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function sourceKey(source: string | null | undefined): string {
  if (source === 'band') return 'hr.src.band';
  if (source === 'health_connect') return 'hr.src.hc';
  if (source === 'watch') return 'hr.src.watch';
  if (source === 'manual') return 'hr.src.manual';
  return 'hr.src.other';
}

export default function HeartRateScreen() {
  return <TrendsScreen metric="heart_rate" />;
}

/** Heart Rate Trends (187:429 / 187:310) and Activity Trends (187:664 / 187:549): the same
 *  screen; steps are added up (lib/heartRate summarizeSteps), heart rate is averaged. */
export function TrendsScreen({ metric }: { metric: 'heart_rate' | 'steps' }) {
  const steps = metric === 'steps';
  const router = useRouter();
  const { elderId: param } = useLocalSearchParams<{ elderId?: string }>();
  const me = useAuthStore((s) => s.user?.id);
  const bucket = useAuthStore((s) => bucketForRole(s.role)) ?? 'family';
  const isElder = bucket === 'elder';
  const [range, setRange] = useState<Range>('today');

  // Whose heart rate: the elder's own; a caregiver's chosen elder (or their first one).
  const circles = useQuery({
    queryKey: ['my_circles'],
    enabled: !isElder && !param,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_circles');
      if (error) throw error;
      return (data ?? []) as { elder_id: string; elder_name: string | null; is_elder: boolean }[];
    },
  });
  const elderId = isElder ? me : param ?? circles.data?.find((c) => !c.is_elder)?.elder_id;

  const elder = useQuery({
    queryKey: ['hr-elder', elderId],
    enabled: !!elderId && !isElder,
    queryFn: async () => {
      const { data } = await supabase.from('profiles').select('display_name, gender').eq('id', elderId!).maybeSingle();
      return { name: (data?.display_name as string | null) ?? '', gender: (data?.gender as string | null) ?? null };
    },
  });
  const name = isolate(elder.data?.name || t('hr.yourElder'));
  const his = elder.data?.gender === 'male' ? t('hr.his') : elder.data?.gender === 'female' ? t('hr.her') : t('hr.their');

  const readings = useQuery({
    queryKey: ['hr-readings', metric, elderId, range],
    enabled: !!elderId,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('vitals')
        .select('value_numeric, captured_at, source')
        .eq('elder_id', elderId!)
        .eq('kind', metric)
        .gte('captured_at', new Date(rangeStart(range, Date.now())).toISOString())
        .order('captured_at', { ascending: true })
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as HrRow[];
    },
  });
  const s = useMemo(() => (steps ? summarizeSteps : summarize)(readings.data ?? [], range), [readings.data, range, steps]);
  const st = steps ? (s as StepSummary) : null;
  const num = (v: number) => (steps ? formatNumber(v) : String(v));
  const whenOf = (iso: string) => (st?.daily ? shortDate(Date.parse(iso)) : formatClock(iso));

  const doctor = useQuery({
    queryKey: ['medicine-doctor', elderId],
    enabled: !!elderId,
    queryFn: () => circleDoctor(elderId!),
  });

  // Device line under the reading: "Salem Band S1 · Connected" while the band is fresh.
  const age = s.last ? Date.now() - Date.parse(s.last.at) : Infinity;
  const connected = s.last?.source === 'band' && age >= -60_000 && age < CONNECTED_MS;
  const deviceLine = s.last
    ? `${t(sourceKey(s.last.source))} · ${connected ? t('hr.connected') : tf('hr.lastSeen', { time: formatClock(s.last.at) })}`
    : null;
  // Readings within about a day read as times (also in Week / Month), longer spans as dates.
  const oneDay = s.from != null && s.to != null && s.to - s.from < 36 * 3600_000;
  const periodLine = s.from != null && s.to != null
    ? oneDay
      ? `${shortDate(s.from)} · ${formatClock(s.from).replace(/\s?[AP]M$/, '')}–${formatClock(s.to)}`
      : `${shortDate(s.from)} – ${shortDate(s.to)}`
    : null;
  const tickLabel = (ms: number) => (oneDay
    ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : shortDate(ms));

  // The frame's 330 on a phone; on a wider screen the line fills the card.
  const [plotW, setPlotW] = useState(PLOT_W);
  // The line, scaled into the 330 × 160 plot between the bottom and top lines; it breaks
  // where readings are missing (a gap), so no line is drawn through time with no data.
  const polys = useMemo(() => {
    if (s.points.length < 2 || s.from == null || s.to == null) return [] as string[];
    const span = Math.max(1, s.to - s.from);
    const h = Math.max(1, s.top - s.bottom);
    const xy = (p: { t: number; v: number }) => `${(((p.t - s.from!) / span) * (plotW - 4) + 2).toFixed(1)},${(PLOT_H - ((p.v - s.bottom) / h) * PLOT_H).toFixed(1)}`;
    const out: string[][] = [[]];
    s.points.forEach((p, i) => {
      if (i > 0 && p.t - s.points[i - 1].t > (st?.pointGapMs ?? GAP_MS[range])) out.push([]);
      out[out.length - 1].push(xy(p));
    });
    return out.filter((seg) => seg.length > 1).map((seg) => seg.join(' '));
  }, [s, st, range, plotW]);

  const [sharing, setSharing] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const shareWithDoctor = async () => {
    if (!doctor.data || !s.last || sharing) return;
    setSharing(true);
    setShareMsg(null);
    try {
      const id = await openConversationWith(doctor.data.user_id);
      const draft = st ? [
        tf('at.sum.head', { who: isElder ? t('hr.sum.me') : name, period: `${t(`hr.range.${range}`)}${periodLine ? ` (${periodLine})` : ''}` }),
        tf(st.daily ? 'at.sum.avg' : 'at.sum.today', { v: formatNumber(st.total) }),
        tf('at.sum.lowHigh', { low: formatNumber(st.low!.value), lowAt: whenOf(st.low!.at), high: formatNumber(st.high!.value), highAt: whenOf(st.high!.at) }),
        tf('hr.sum.count', { n: s.count, src: t(sourceKey(s.last.source)) }) + (s.gaps ? ` ${tf('hr.sum.gaps', { n: s.gaps })}` : ''),
      ].join('\n') : [
        tf('hr.sum.head', { who: isElder ? t('hr.sum.me') : name, period: `${t(`hr.range.${range}`)}${periodLine ? ` (${periodLine})` : ''}` }),
        tf('hr.sum.last', { v: s.last.value, time: formatClock(s.last.at) }),
        tf('hr.sum.lowHigh', { low: s.low!.value, lowAt: formatClock(s.low!.at), high: s.high!.value, highAt: formatClock(s.high!.at) }),
        tf('hr.sum.count', { n: s.count, src: t(sourceKey(s.last.source)) }) + (s.gaps ? ` ${tf('hr.sum.gaps', { n: s.gaps })}` : ''),
      ].join('\n');
      router.push({ pathname: '/messages/[id]', params: { id, draft } });
    } catch {
      setShareMsg(t('hr.shareFailed'));
    } finally {
      setSharing(false);
    }
  };

  const showSource = () => Alert.alert(
    t('hr.dataSource'),
    s.last ? tf('hr.sourceBody', { src: t(sourceKey(s.last.source)), time: formatClock(s.last.at), n: s.count }) : t('hr.noReadings'),
  );

  const loading = !elderId || readings.isLoading;

  return (
    <FieldScreen>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Figma: SOS pill at (289, 65); title 35 bold at y 91. */}
        <View style={styles.sos}><SosButton variant="pill" /></View>
        <Text style={styles.title} accessibilityRole="header">{t(steps ? 'at.title' : 'hr.title')}</Text>

        <View style={styles.ranges} accessibilityRole="tablist">
          {(['today', 'week', 'month'] as Range[]).map((r) => (
            <Pressable key={r} onPress={() => setRange(r)} accessibilityRole="tab" accessibilityState={{ selected: range === r }}
              aria-selected={range === r}
              style={({ pressed }) => [styles.range, range === r && styles.rangeOn, pressed && styles.pressed]}>
              <Text style={[styles.rangeText, range === r && styles.rangeTextOn]}>{t(`hr.range.${r}`)}{range === r ? ' ✓' : ''}</Text>
            </Pressable>
          ))}
        </View>

        <View style={[styles.main, steps && styles.mainSteps]}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{s.last ? tf('hr.lastReading', { time: formatClock(s.last.at) }) : t(loading ? 'common.loading' : 'hr.noReadings')}</Text>
          </View>
          <View style={styles.metric}>
            {steps ? null : <Text style={styles.metricLabel}>{t('hr.heartRate')}</Text>}
            {st ? (
              <View style={styles.reading}>
                <Text style={styles.value}>{s.last ? formatNumber(st.total) : '—'}</Text>
                <Text style={[styles.value, styles.stepsUnit]}>{t(st.daily ? 'at.stepsADay' : 'at.steps')}</Text>
              </View>
            ) : (
              <View style={styles.reading}>
                <Text style={styles.value}>{s.last ? s.last.value : '—'}</Text>
                <Text style={styles.unit}>bpm</Text>
              </View>
            )}
            {deviceLine ? <Text style={styles.small}>{deviceLine}</Text> : null}
          </View>
          <View style={styles.trend} onLayout={(e) => { const w = e.nativeEvent.layout.width; setPlotW(Math.max(w, Math.min(PLOT_W, w + 16))); }}>
            <View style={styles.chartTop}>
              {steps ? null : <Text style={styles.axis}>{s.top} bpm</Text>}
              <View style={styles.badge}><Text style={styles.badgeText}>{t(s.last?.source === 'band' ? 'hr.bandReadings' : 'hr.readings')}</Text></View>
            </View>
            <Svg width={plotW} height={PLOT_H} style={styles.plot} accessibilityLabel={t(steps ? 'at.chartLabel' : 'hr.chartLabel')}>
              {[0.2, 0.45, 0.7].map((y) => (
                <Line key={y} x1={0} x2={plotW} y1={PLOT_H * y} y2={PLOT_H * y} stroke="#e8eaf6" strokeWidth={1} />
              ))}
              {polys.map((pts, i) => <Polyline key={i} points={pts} fill="none" stroke={NAVY} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />)}
            </Svg>
            <View style={styles.ticks}>
              {s.ticks.map((tk, i) => <Text key={i} style={styles.axis}>{tickLabel(tk)}</Text>)}
            </View>
          </View>
          {periodLine ? <Text style={styles.period}>{periodLine}</Text> : null}
        </View>

        <View style={[styles.content, steps && styles.contentSteps]}>
          <View style={styles.pair}>
            <View style={[styles.metric, styles.half]}>
              <Text style={styles.metricLabel}>{t(steps ? 'at.lowest' : 'hr.lowest')}</Text>
              <View style={styles.reading}><Text style={[styles.value, steps && styles.pairSteps]}>{s.low ? num(s.low.value) : '—'}</Text>{steps ? null : <Text style={styles.unit}>bpm</Text>}</View>
              <Text style={styles.small}>{s.low ? whenOf(s.low.at) : ' '}</Text>
            </View>
            <View style={[styles.metric, styles.half]}>
              <Text style={styles.metricLabel}>{t(steps ? 'at.highest' : 'hr.highest')}</Text>
              <View style={styles.reading}><Text style={[styles.value, steps && styles.pairSteps]}>{s.high ? num(s.high.value) : '—'}</Text>{steps ? null : <Text style={styles.unit}>bpm</Text>}</View>
              <Text style={styles.small}>{s.high ? whenOf(s.high.at) : ' '}</Text>
            </View>
          </View>

          <View style={styles.info}>
            <Text style={styles.infoTitle}>{t('hr.lookTitle')}</Text>
            <Text style={styles.infoBody}>{isElder ? t('hr.lookElder') : tf('hr.lookFamily', { name })}</Text>
          </View>

          <View style={styles.details}>
            <Detail icon="watch" title={t('hr.dataSource')} sub={s.last ? tf('hr.readingsFrom', { src: t(sourceKey(s.last.source)) }) : t('hr.noReadings')}
              action={t('hr.viewDetails')} onAction={showSource} />
            <Detail icon="activity" title={t('hr.quality')}
              sub={s.count === 0 ? t('hr.noReadings') : s.gaps === 0 ? t('hr.noGaps') : tf(s.gaps === 1 ? 'hr.gapsOne' : 'hr.gaps', { n: s.gaps })}
              action={s.count === 0 ? '—' : s.gaps === 0 ? t('hr.complete') : t('hr.hasGaps')} />
            <Detail icon="shield" title={t('hr.sharing')}
              sub={isElder ? t(steps ? 'at.sharingElder' : 'hr.sharingElder') : tf(steps ? 'at.sharingFamily' : 'hr.sharingFamily', { name, his })}
              action={t('hr.active')} />
          </View>

          {doctor.data ? (
            <Pressable onPress={shareWithDoctor} disabled={!s.last || sharing} accessibilityRole="button"
              style={({ pressed }) => [styles.share, (!s.last || sharing) && styles.disabled, pressed && styles.pressed]}>
              <Text style={styles.shareText}>{t('hr.shareDr')}</Text>
              <Feather name="send" size={22} color={colors.textInverse} />
            </Pressable>
          ) : doctor.isFetched ? <Text style={styles.note}>{t('hr.noDoctor')}</Text> : null}
          {shareMsg ? <Text style={styles.note}>{shareMsg}</Text> : null}
        </View>
      </ScrollView>
      <RoleTabBar active="home" />
    </FieldScreen>
  );
}

function Detail({ icon, title, sub, action, onAction }: { icon: 'watch' | 'activity' | 'shield'; title: string; sub: string; action: string; onAction?: () => void }) {
  const right = <Text style={styles.detailAction}>{action}</Text>;
  return (
    <View style={styles.detail}>
      <View style={styles.symbol}><Feather name={icon} size={20} color={NAVY} /></View>
      <View style={styles.detailText}>
        <Text style={styles.detailTitle}>{title}</Text>
        <Text style={styles.detailSub}>{sub}</Text>
      </View>
      {onAction ? <Pressable onPress={onAction} hitSlop={12} accessibilityRole="button">{right}</Pressable> : right}
    </View>
  );
}

const styles = StyleSheet.create({
  // Figma 187:429 (393 wide, from the top of the screen; the safe area gives 54).
  scroll: { paddingBottom: 24 },
  sos: { position: 'absolute', right: 20, top: 13, zIndex: 1 },
  title: { marginHorizontal: 20, marginTop: 44, fontFamily: fontFor(700), fontSize: 35, lineHeight: 46, color: colors.textInverse },
  ranges: { flexDirection: 'row', gap: 8, marginHorizontal: 20, marginTop: 14 },
  range: { flex: 1, minHeight: 60, borderRadius: 16, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  rangeOn: { backgroundColor: NAVY },
  rangeText: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27, color: NAVY },
  rangeTextOn: { color: colors.textInverse },
  pressed: { opacity: 0.85 },
  main: {
    marginHorizontal: 20, marginTop: 33, backgroundColor: colors.surface, borderRadius: 16,
    paddingHorizontal: 20, paddingVertical: 10, gap: 12, alignItems: 'center',
  },
  badge: { backgroundColor: '#f5f7ff', borderRadius: 100, paddingHorizontal: 12, paddingVertical: 4 },
  badgeText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: SLATE },
  metric: { backgroundColor: colors.surface, borderRadius: 16, padding: 16, gap: 6, alignSelf: 'stretch' },
  metricLabel: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 23, color: SLATE },
  reading: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'flex-end', gap: 5 },
  value: { fontFamily: fontFor(600, { latin: true }), fontSize: 32, lineHeight: 39, color: NAVY },
  unit: { fontFamily: fontFor(400), fontSize: 12, color: SLATE },
  stepsUnit: { fontFamily: fontFor(600) },
  // Activity frame 187:664: the main card is 429 high (244 → 673), its content centred.
  mainSteps: { minHeight: 429, justifyContent: 'center' },
  // …and the block under it sits lower (its 780-high column is centred): pair label at 753.
  contentSteps: { marginTop: 64 },
  pairSteps: { fontSize: 24, lineHeight: 29 },
  small: { fontFamily: fontFor(400), fontSize: 12, lineHeight: 20, color: SLATE },
  trend: { gap: 10, alignSelf: 'stretch' },
  chartTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  axis: { fontFamily: fontFor(400), fontSize: 11, color: SLATE },
  plot: { alignSelf: 'center' },
  ticks: { flexDirection: 'row', justifyContent: 'space-between' },
  period: { alignSelf: 'stretch', fontFamily: fontFor(400), fontSize: 12, lineHeight: 20, color: SLATE },
  content: { marginTop: 33, marginHorizontal: 20, gap: 18 },
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1, minWidth: 0 },
  info: { backgroundColor: '#e8eaf6', borderRadius: 16, padding: 16, gap: 12 },
  infoTitle: { fontFamily: fontFor(700), fontSize: 16, lineHeight: 26, color: NAVY },
  infoBody: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 23, color: SLATE },
  details: { backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60 },
  symbol: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center' },
  detailText: { flex: 1, minWidth: 0, gap: 2 },
  detailTitle: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 28, color: INK },
  detailSub: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: SLATE },
  detailAction: { fontFamily: fontFor(400), fontSize: 13, color: NAVY },
  share: {
    minHeight: 60, borderRadius: 16, backgroundColor: NAVY, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 10, paddingHorizontal: 18,
  },
  shareText: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27, color: colors.textInverse },
  disabled: { opacity: 0.5 },
  note: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 20, color: colors.textInverse, textAlign: 'center' },
});
