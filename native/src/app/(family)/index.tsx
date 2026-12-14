// Caregiver home — Figma "care giver home" (187:123; was 52:1910).
//
//   wordmark + bell · the elder ("{name}'s Health", band status) · Daily check-in ·
//   heart rate / skin temp / activity · adherence today · Rafiq report · location ·
//   Health reports (7 / 30 days: heart rate and steps a day, View health reports)
//
// Real data only, through row-level security: the report is Rafiq's health
// status for the elder (never a word of their conversations with Rafiq); the
// location block shows only to members with the location permission: "Current Location"
// with LIVE only while the last position is under 5 minutes old, otherwise "Last known
// location · time". The Daily check-in shows the elder's mood answer only when the elder
// shares their mood with the family (Rafiq chat settings).
// Messages, alerts, the circle and visits are under More
// (docs/DESIGN_DIFFERENCES.md).
import { type ReactNode, useMemo, useState } from 'react';
import { Feather } from '@react-native-vector-icons/feather';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@/navigation/router';
import { Avatar } from '@/components/Avatar';
import { TabBar, TABS_FOR, type TabKey } from '@/components/dashboard';
import { VitalCards, bandLine, shortWhen } from '@/components/VitalCards';
import { rafiqLine } from '@/components/trends/TrendsCard';
import { BellIcon, MapPinIcon, MessageCircleIcon } from '@/components/icons';
import { supabase } from '@/lib/supabase';
import { useRafiqCard } from '@/lib/rafiq';
import { type CardModel, familyCard } from '@/lib/rafiqChat/familyCard';
import { useRafiqFamily } from '@/lib/rafiqChat/useRafiqFamily';
import { useElderStats, useTodayDoses } from '@/lib/elderHomeData';
import { adherenceToday, type ElderStats } from '@/lib/elderHome';
import { useTrendSeries } from '@/lib/trends';
import { type Bar, type CheckIn, checkIn, dailyBars, type MoodRow, rangeLabel, STEP_GOAL } from '@/lib/caregiverHome';
import { formatClock, formatDate, formatNumber, getLocale, t, tf } from '@/lib/i18n';
import { colors, radius, textStyle, type TextToken } from '@/theme/tokens';

type Circle = { circle_id: string; elder_id: string; elder_name: string | null; is_elder: boolean };
type Fix = { captured_at: string; zone_name: string | null; inside_zone: boolean | null };

export default function FamilyHome() {
  const router = useRouter();

  // The elder we look after: the first circle where we are not the elder.
  const circles = useQuery<Circle[]>({
    queryKey: ['my_circles'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_circles');
      if (error) throw error;
      return (data ?? []) as Circle[];
    },
  });
  const elder = useMemo(() => (circles.data ?? []).find((c) => !c.is_elder), [circles.data]);
  const elderId = elder?.elder_id;
  const name = (elder?.elder_name ?? '').trim().split(/\s+/)[0] || (elder?.elder_name ?? '');

  const unread = useQuery({
    queryKey: ['unread'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('unread_notification_count');
      if (error) throw error;
      return (data as number) ?? 0;
    },
  });

  const stats = useElderStats(elderId);
  const doses = useTodayDoses(elderId);
  const rafiq = useRafiqCard(elderId);
  const rafiqFamily = useRafiqFamily(elderId);
  const report = rafiqLine(rafiq.data, rafiq.isError, name, getLocale() === 'ar' ? 'ar' : 'en');

  // Daily check-in: the elder's latest mood answer (row-level security: caregivers with the
  // health permission, never doctors); shown only if the elder shares their mood.
  const mood = useQuery<MoodRow | null>({
    queryKey: ['home_mood', elderId],
    enabled: !!elderId,
    retry: false,
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('elder_moods').select('day, mood, updated_at')
        .eq('elder_id', elderId!).order('day', { ascending: false }).limit(1);
      if (error) return null;
      return ((data ?? []) as MoodRow[])[0] ?? null;
    },
  });
  const summary = rafiqFamily.data?.summary ?? null;
  const check = checkIn(summary?.chat_enabled ? summary.mood_shared : null, mood.data ?? null, Date.now());

  // Health reports: a value a day from the Trend Watch summaries (31 days covers 30 bars).
  const series = useTrendSeries(elderId, 31);

  // Location only for members allowed to see it; doctors never are.
  const location = useQuery<Fix | null>({
    queryKey: ['home_location', elderId],
    enabled: !!elderId,
    retry: false,
    queryFn: async () => {
      const { data: may } = await supabase.rpc('can_read_location', { p_elder_id: elderId });
      if (may !== true) return null;
      const { data, error } = await supabase.rpc('elder_live_location', { p_elder_id: elderId });
      if (error) return null;
      return ((Array.isArray(data) ? data[0] : data) as Fix | undefined) ?? null;
    },
  });

  const onTab = (key: TabKey) => {
    if (key === 'rafiq') router.push(elderId ? { pathname: '/rafiq-chat', params: { elderId } } : '/rafiq-chat');
    if (key === 'circle') router.push('/(family)/circle');
    if (key === 'map') router.push('/location');
    if (key === 'more') router.push('/(family)/more');
  };

  return (
    <CaregiverHomeView
      elderName={elder?.elder_name ?? null}
      hasElder={circles.isFetched ? !!elder : null}
      stats={stats.data ?? null}
      report={report}
      rafiqChat={familyCard(rafiqFamily.data?.summary ?? null, rafiqFamily.data?.openUrgent ?? false, (elder?.elder_name ?? '').trim().split(/\s+/)[0] ?? '', getLocale() === 'ar' ? 'ar' : 'en')}
      onAlerts={() => router.push('/(family)/alerts')}
      onFiles={() => elderId && router.push({ pathname: '/rafiq-files', params: { elderId } })}
      location={location.data ?? null}
      adherence={adherenceToday(doses.data ?? [])}
      unread={unread.data ?? 0}
      onBell={() => router.push('/notifications')}
      onMessages={() => router.push('/messages')}
      onElder={() => router.push('/(family)/circle')}
      onReport={() => elderId && router.push({ pathname: '/rafiq', params: { elderId } })}
      onLocation={() => router.push('/location')}
      onAddMember={() => router.push('/link/add')}
      onTab={onTab}
      checkIn={check}
      series={{ hr: series.data?.get('resting_hr') ?? [], steps: series.data?.get('activity') ?? [] }}
      onHeartRate={() => router.push(elderId ? { pathname: '/heart-rate', params: { elderId } } : '/heart-rate')}
      onActivity={() => router.push(elderId ? { pathname: '/activity', params: { elderId } } : '/activity')}
      onReports={() => elderId && router.push({ pathname: '/trends/[elderId]', params: { elderId } })}
    />
  );
}

export type CaregiverHomeProps = {
  elderName: string | null;
  hasElder: boolean | null;          // null = still loading
  stats: ElderStats | null;
  report: ReturnType<typeof rafiqLine>;
  /** Rafiq chat: only what the elder shared (optional: the design preview leaves it out). */
  rafiqChat?: CardModel;
  onAlerts?: () => void;
  /** D2: the shared lab results / X-rays */
  onFiles?: () => void;
  location: Fix | null;
  adherence: ReturnType<typeof adherenceToday>;
  unread: number;
  onBell: () => void;
  /** The white bubble beside the bell (14 Dec frame 187:123): the messages list. */
  onMessages?: () => void;
  onElder: () => void;
  onReport: () => void;
  onLocation: () => void;
  onAddMember: () => void;
  onTab: (key: TabKey) => void;
  /** Daily check-in (null: hidden). */
  checkIn?: CheckIn | null;
  /** Health reports: a value a day (resting heart rate, steps). */
  series?: { hr: { day: string; value: number }[]; steps: { day: string; value: number }[] };
  onHeartRate?: () => void;
  /** Activity stat card and Activity trend card: Activity Trends. */
  onActivity?: () => void;
  onReports?: () => void;
};

/** The screen itself, data in, events out — also rendered by the emulator-only design preview. */
export function CaregiverHomeView(p: CaregiverHomeProps) {
  const band = p.stats?.band;
  const name = (p.elderName ?? '').trim().split(/\s+/)[0] || (p.elderName ?? '');
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.top}>
        <Image source={require('@/assets/brand/wordmark-white.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="Salem" />
        <View style={styles.topRight}>
          <Pressable onPress={p.onMessages} style={styles.bubble} accessibilityRole="button" accessibilityLabel={t('messages.title')} hitSlop={{ top: 12, bottom: 12, left: 12, right: 4 }}>
            <MessageCircleIcon size={28} color={colors.textInverse} width={1.5} />
          </Pressable>
          <Pressable onPress={p.onBell} style={styles.bell} accessibilityRole="button" accessibilityLabel={t('more.notifications')} hitSlop={8}>
            <BellIcon dot={p.unread > 0} />
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {p.hasElder === false ? (
          <View style={[styles.block, styles.empty]}>
            <Text style={styles.blockSub}>{t('ch.noElder')}</Text>
            <Pressable onPress={p.onAddMember} style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]} accessibilityRole="button">
              <Text style={styles.emptyButtonText}>{t('more.addMember')}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Pressable onPress={p.onElder} style={styles.profile} accessibilityRole="button" accessibilityLabel={t('ch.openCircle')}>
              <Avatar displayName={p.elderName} size={40} />
              <Feather name="edit" size={12} color={colors.textInverse} />
              <View style={styles.profileText}>
                <Text style={styles.profileName} numberOfLines={1}>{name ? tf('ch.health', { name }) : t('common.loading')}</Text>
                {band && band.kind !== 'none' ? (
                  <View style={styles.statusRow}>
                    {band.kind === 'connected' ? <View style={styles.statusDot} /> : null}
                    <Text style={[styles.status, band.kind !== 'connected' && styles.statusNeutral]} numberOfLines={1}>
                      {band.kind === 'connected' ? t('ch.connected') : bandLine(band)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </Pressable>

            {p.checkIn ? <CheckInCard c={p.checkIn} name={name} /> : null}

            <View style={styles.metrics}>
              <VitalCards stats={p.stats} side={EDGE} onHeartRate={p.onHeartRate} onActivity={p.onActivity} stepGoal />
            </View>

            <View style={styles.adherence}>
              <View style={styles.adherenceHead}>
                <Text style={styles.blockTitle}>{t('ch.adherence')}</Text>
                {p.adherence ? <Text style={styles.pct}>{p.adherence.pct}%</Text> : null}
              </View>
              {p.adherence ? (
                <>
                  <View style={styles.track}><View style={[styles.fill, { width: `${p.adherence.pct}%` }]} /></View>
                  <Text style={styles.caption}>{tf('ch.adherenceCaption', { done: p.adherence.done, total: p.adherence.total })}</Text>
                </>
              ) : <Text style={styles.caption}>{t('eh.noMeds')}</Text>}
            </View>

            <View style={styles.cards}>
              <Pressable onPress={p.onReport} style={({ pressed }) => [styles.report, pressed && styles.pressed]} accessibilityRole="button">
                <View style={styles.reportTitleRow}>
                  <MessageCircleIcon />
                  <Text style={styles.reportTitle}>{t('ch.report')}</Text>
                </View>
                <Text style={[styles.reportBody, p.report.tone === 'attention' && styles.reportAttention]}>{p.report.line}</Text>
                {p.report.preview ? <Text style={styles.reportBody} numberOfLines={2}>{p.report.preview.split('\n')[0]}</Text> : null}
                <Text style={styles.reportHint}>{t('ch.reportOpen')}</Text>
              </Pressable>

              {p.rafiqChat?.show ? (
                <View style={styles.report}>
                  <View style={styles.reportTitleRow}>
                    <MessageCircleIcon />
                    <Text style={styles.reportTitle}>{t('ch.rafiqChat')}</Text>
                  </View>
                  {p.rafiqChat.urgent ? (
                    <Pressable onPress={p.onAlerts} style={({ pressed }) => [styles.urgent, pressed && styles.pressed]} accessibilityRole="button">
                      <Text style={styles.urgentText}>{p.rafiqChat.urgent}</Text>
                    </Pressable>
                  ) : null}
                  {p.rafiqChat.concern ? <Text style={[styles.reportBody, styles.reportAttention]}>{p.rafiqChat.concern}</Text> : null}
                  {p.rafiqChat.plans.length ? (
                    <View style={styles.planRow}>
                      {p.rafiqChat.plans.map((x, i) => <Text key={i} style={styles.planChip}>{x.mark} {x.label}</Text>)}
                    </View>
                  ) : null}
                  {p.rafiqChat.files ? (
                    <Pressable onPress={p.onFiles} style={({ pressed }) => pressed && styles.pressed} accessibilityRole="button">
                      <Text style={[styles.reportBody, styles.filesLink]}>{p.rafiqChat.files} ›</Text>
                    </Pressable>
                  ) : null}
                  {p.rafiqChat.note ? <Text style={styles.reportHint}>{p.rafiqChat.note}</Text> : null}
                </View>
              ) : null}

              {p.location ? <LocationRow fix={p.location} onPress={p.onLocation} /> : null}
            </View>

            <Text style={styles.reportsTitle}>{t('ch.reports')}</Text>
            <HealthReports stats={p.stats} series={p.series} onHeartRate={p.onHeartRate} onActivity={p.onActivity} onReports={p.onReports} />
          </>
        )}
      </ScrollView>
      <TabBar active="home" onSelect={p.onTab} tabs={TABS_FOR.family} />
    </SafeAreaView>
  );
}

function CheckInCard({ c, name }: { c: CheckIn; name: string }) {
  const line = c.kind === 'private' ? tf('ch.checkIn.private', { name })
    : c.kind === 'waiting' ? tf('ch.checkIn.waiting', { name })
    : tf(`ch.checkIn.${c.mood ?? 'good'}`, { name });
  return (
    <View style={styles.checkIn}>
      <View style={styles.checkInText}>
        <Text style={styles.checkInTitle}>{t('ch.checkIn')}</Text>
        <Text style={styles.checkInBody}>{line}</Text>
      </View>
      {c.kind === 'done' ? <Text style={styles.chipDone}>{t('ch.complete')}</Text> : null}
      {c.kind === 'waiting' ? <Text style={styles.chipWaiting}>{t('ch.waiting')}</Text> : null}
    </View>
  );
}

const LIVE_MS = 5 * 60_000;

function LocationRow({ fix, onPress }: { fix: Fix; onPress: () => void }) {
  const live = Date.now() - Date.parse(fix.captured_at) < LIVE_MS;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.block, styles.locationRow, pressed && styles.pressed]} accessibilityRole="button">
      <View style={styles.mapTile}><MapPinIcon color={colors.accent} /></View>
      <View style={styles.flex}>
        <Text style={styles.blockTitle}>{live ? t('ch.currentLocation') : tf('ch.lastLocation', { time: shortWhen(fix.captured_at) })}</Text>
        <Text style={styles.blockSub} numberOfLines={1}>
          {fix.inside_zone && fix.zone_name ? fix.zone_name : t('ch.locationTap')}
        </Text>
      </View>
      {live ? <Text style={styles.liveChip}>{t('ch.live')}</Text> : null}
    </Pressable>
  );
}

const loc = () => (getLocale() === 'ar' ? 'ar-EG' : 'en-US');

/** Health reports: 7 / 30 days of heart rate and steps, a bar a day (today darker). */
function HealthReports({ stats, series, onHeartRate, onActivity, onReports }: {
  stats: ElderStats | null;
  series?: CaregiverHomeProps['series'];
  onHeartRate?: () => void;
  onActivity?: () => void;
  onReports?: () => void;
}) {
  const [days, setDays] = useState<7 | 30>(7);
  const now = Date.now();
  const hrBars = dailyBars(series?.hr ?? [], days, now, stats?.heartRate?.bpm ?? null);
  const stepBars = dailyBars(series?.steps ?? [], days, now, stats?.steps ?? null);
  const hr = stats?.heartRate ?? null;
  const steps = stats?.steps ?? null;
  const hrWhen = hr
    ? (new Date(hr.at).toDateString() === new Date().toDateString() ? tf('ch.todayAt', { time: formatClock(hr.at) }) : formatDate(hr.at))
    : null;
  return (
    <View style={styles.reports}>
      <View style={styles.rangeRow} accessibilityRole="tablist">
        {([7, 30] as const).map((d) => (
          <Pressable key={d} onPress={() => setDays(d)} style={[styles.rangeBtn, days === d && styles.rangeOn]}
            accessibilityRole="tab" accessibilityState={{ selected: days === d }} aria-selected={days === d} accessibilityLabel={t(d === 7 ? 'ch.days7' : 'ch.days30')}>
            <Text style={[styles.rangeText, days === d && styles.rangeTextOn]}>{t(d === 7 ? 'ch.days7' : 'ch.days30')}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.trendHead}>
        <Text style={styles.trendTitle}>{t(days === 7 ? 'ch.weekly' : 'ch.monthly')}</Text>
        <Text style={styles.trendSub}>{rangeLabel(hrBars[0].day, hrBars[hrBars.length - 1].day, loc())}</Text>
      </View>
      <TrendCard
        icon={<Feather name="heart" size={20} color={NAVY} />}
        title={t('ch.hrTitle')}
        value={hr ? `${hr.bpm} bpm` : '—'}
        bars={hrBars}
        footer={hrWhen ? tf('ch.latest', { when: hrWhen }) : t('ch.noDays')}
        onPress={onHeartRate}
      />
      <TrendCard
        title={t('ch.activityTitle')}
        value={steps != null ? tf('ch.steps', { n: formatNumber(steps) }) : '—'}
        bars={stepBars}
        footer={steps != null
          ? tf('ch.stepGoal', { pct: Math.round((steps / STEP_GOAL) * 100), goal: formatNumber(STEP_GOAL) })
          : t('ch.noDays')}
        onPress={onActivity}
      />
      <Pressable onPress={onReports} style={({ pressed }) => [styles.viewReports, pressed && styles.pressed]} accessibilityRole="button">
        <Text style={styles.rangeText}>{t('ch.viewReports')}</Text>
      </Pressable>
    </View>
  );
}

function TrendCard({ icon, title, value, bars, footer, onPress }: {
  icon?: ReactNode; title: string; value: string; bars: Bar[]; footer: string; onPress?: () => void;
}) {
  const month = bars.length > 7;
  const label = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString(loc(), o);
  const body = (
    <>
      <View style={styles.trendTitleRow}>
        {icon}
        <Text style={styles.trendCardTitle}>{title}</Text>
      </View>
      <Text style={styles.trendValue}>{value}</Text>
      <View style={[styles.barsRow, month && styles.barsRowMonth]}>
        {bars.map((b) => (
          <View key={b.day} style={styles.barCol}>
            <View style={[styles.dayBar, { height: b.height || 2 }, b.today && styles.dayBarToday, !b.height && styles.dayBarEmpty]} />
            {month ? null : <Text style={styles.dayLabel}>{label(b.day, { weekday: 'short' })}</Text>}
          </View>
        ))}
      </View>
      {month ? (
        <View style={styles.monthEnds}>
          <Text style={styles.dayLabel}>{label(bars[0].day, { month: 'short', day: 'numeric' })}</Text>
          <Text style={styles.dayLabel}>{label(bars[bars.length - 1].day, { month: 'short', day: 'numeric' })}</Text>
        </View>
      ) : null}
      <Text style={styles.trendFoot}>{footer}</Text>
    </>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.trendCard, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={title}>
      {body}
    </Pressable>
  ) : <View style={styles.trendCard}>{body}</View>;
}

const NAVY = '#1a237e';

// Inter in the frame; the same sizes in Noto Sans Arabic when the app is in Arabic.
const T = {
  name: { size: 18, line: 22, weight: 800 },
  status: { size: 11, line: 13, weight: 600 },
  reportTitle: { size: 14, line: 17, weight: 800 },
  reportBody: { size: 13, line: 18, weight: 500 },
  blockTitle: { size: 14, line: 17, weight: 700 },
  blockSub: { size: 13, line: 16, weight: 400 },
  pct: { size: 14, line: 17, weight: 800, latin: true },
  caption: { size: 12, line: 15, weight: 400 },
  checkTitle: { size: 18, line: 23, weight: 700 },
  checkBody: { size: 14, line: 18, weight: 400 },
  chip: { size: 11, line: 14, weight: 600 },
  live: { size: 11, line: 13, weight: 700 },
  reports: { size: 35, line: 45, weight: 700 },
  range: { size: 14, line: 18, weight: 600 },
  trendTitle: { size: 20, line: 26, weight: 700 },
  trendSub: { size: 13, line: 17, weight: 400 },
  cardTitle: { size: 16, line: 21, weight: 700 },
  value: { size: 23, line: 30, weight: 700 },
  day: { size: 10, line: 13, weight: 500 },
  foot: { size: 12, line: 16, weight: 400 },
} satisfies Record<string, TextToken>;

// Every block has the same space at its left and right (Adam, 14 Dec 2026).
const EDGE = 16;

const styles = StyleSheet.create({
  filesLink: { color: colors.primary, textDecorationLine: 'underline' },
  safe: { flex: 1, backgroundColor: colors.primary },
  scroll: { paddingBottom: 24 },
  flex: { flex: 1 },
  pressed: { opacity: 0.92 },

  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingStart: 1, paddingEnd: EDGE, paddingTop: 18 },
  logo: { width: 162, height: 58 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 11, marginTop: 5 },
  bubble: { width: 35, height: 28, alignItems: 'center', justifyContent: 'center' },
  bell: { width: 36, height: 36, borderRadius: radius.pill, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },

  profile: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16, paddingHorizontal: EDGE, marginTop: 7 },
  profileText: { flex: 1, gap: 2 },
  profileName: { ...textStyle(T.name), color: colors.textInverse },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.success },
  status: { ...textStyle(T.status), color: colors.success },
  statusNeutral: { color: colors.onPrimaryMuted },

  cards: { marginHorizontal: EDGE, gap: 13, marginTop: 15 },
  report: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.primary, padding: 18, gap: 12 },
  reportTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  urgent: { backgroundColor: colors.alertCritical, borderRadius: 12, padding: 12 },
  urgentText: { ...textStyle(T.reportTitle), color: colors.textInverse },
  planRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  planChip: { ...textStyle(T.reportBody), color: colors.primary, backgroundColor: colors.lavender, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  reportTitle: { ...textStyle(T.reportTitle), color: colors.primary },
  reportBody: { ...textStyle(T.reportBody), color: '#444444' },
  reportAttention: { color: colors.alertWarning },
  reportHint: { ...textStyle(T.caption), color: colors.textSecondary },

  block: { backgroundColor: colors.surface, borderRadius: 20, padding: 16 },
  empty: { marginHorizontal: EDGE, marginTop: 24, gap: 16 },
  emptyButton: { minHeight: 56, borderRadius: radius.button, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  emptyButtonText: { ...textStyle(T.blockTitle), color: colors.textInverse },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mapTile: { width: 48, height: 48, borderRadius: 12, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  blockTitle: { ...textStyle(T.blockTitle), color: colors.textPrimary },
  blockSub: { ...textStyle(T.blockSub), color: colors.textSecondary },

  adherence: { backgroundColor: colors.surface, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10, gap: 12, marginHorizontal: EDGE, marginTop: 14 },
  adherenceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pct: { ...textStyle(T.pct), color: colors.accent },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  fill: { height: 8, backgroundColor: colors.accent },
  caption: { ...textStyle(T.caption), color: colors.textSecondary },

  checkIn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#e8eaf6', borderRadius: 16, padding: 16, marginHorizontal: EDGE, marginTop: 3 },
  checkInText: { flex: 1, gap: 3 },
  checkInTitle: { ...textStyle(T.checkTitle), color: NAVY },
  checkInBody: { ...textStyle(T.checkBody), color: '#151934' },
  chipDone: { ...textStyle(T.chip), color: '#02542d', backgroundColor: '#ebffee', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  chipWaiting: { ...textStyle(T.chip), color: '#4c5671', backgroundColor: colors.surface, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  metrics: { marginTop: 16 },
  liveChip: { ...textStyle(T.live), color: colors.accent, backgroundColor: colors.accentSoft, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },

  reportsTitle: { ...textStyle(T.reports), color: colors.textInverse, marginHorizontal: EDGE, marginTop: 31 },
  reports: { paddingHorizontal: EDGE, paddingTop: 41, gap: 18 },
  rangeRow: { flexDirection: 'row', gap: 8 },
  rangeBtn: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 10 },
  rangeOn: { backgroundColor: NAVY },
  rangeText: { ...textStyle(T.range), color: NAVY, textAlign: 'center' },
  rangeTextOn: { color: colors.textInverse },
  trendHead: { gap: 4 },
  trendTitle: { ...textStyle(T.trendTitle), color: colors.textInverse },
  trendSub: { ...textStyle(T.trendSub), color: colors.textInverse },
  trendCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 14, gap: 7 },
  trendTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trendCardTitle: { ...textStyle(T.cardTitle), color: NAVY, flex: 1 },
  trendValue: { ...textStyle(T.value), color: '#151934' },
  barsRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7, minHeight: 81 },
  barsRowMonth: { gap: 2, minHeight: 65 },
  barCol: { flex: 1, alignItems: 'center', gap: 3 },
  dayBar: { alignSelf: 'stretch', borderRadius: 4, backgroundColor: '#b8c6ef' },
  dayBarToday: { backgroundColor: '#0d47a1' },
  dayBarEmpty: { backgroundColor: '#e3e7f3' },
  dayLabel: { ...textStyle(T.day), color: '#4c5671' },
  monthEnds: { flexDirection: 'row', justifyContent: 'space-between' },
  trendFoot: { ...textStyle(T.foot), color: '#4c5671' },
  viewReports: { minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 10 },
});
