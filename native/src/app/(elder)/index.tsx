// Elder home — Figma "Elder home , medication checklist& care circle" (187:1234; was 118:331).
//
//   avatar + wordmark · SOS pill + band badge · heart rate / pressure / activity cards ·
//   "Your medication" (✎ → Medicines): the Medication checklist card (n of m confirmed,
//   Edit, a row a dose: Taken · time / Took it / Upcoming), "all taken", "Did you take …?" ·
//   "your care circle": you, a caregiver, a doctor · Call your caregiver / doctor
//
// Real data only (lib/elderHome.ts): no sample numbers, pressure hidden without
// a real reading, call buttons only for a stored number (they open the phone's
// dialer — no in-app calling). Messages, reminders, readings and settings are
// one tap away under More (docs/DESIGN_DIFFERENCES.md).
import { useMemo } from 'react';
import { Fragment } from 'react';
import { Feather } from '@react-native-vector-icons/feather';
import { Image, Linking, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/navigation/router';
import { TabBar, TABS_FOR, type TabKey } from '@/components/dashboard';
import { SosButton } from '@/components/SosButton';
import { VitalCards, bandLine } from '@/components/VitalCards';
import { Avatar } from '@/components/Avatar';
import { BellIcon, CareTriangle, DoubleCheckIcon, MessageCircleIcon, PhoneIcon } from '@/components/icons';
import { supabase } from '@/lib/supabase';
import { useCircleCorners, useElderStats, useTodayDoses } from '@/lib/elderHomeData';
import { useElderLocation } from '@/lib/locationPrompt';
import { useBand } from '@/lib/bandBle';
import { useAuthStore } from '@/stores/authStore';
import { SHOW_CALL_BUTTONS, SHOW_HOME_AVATAR } from '@/lib/hiddenUi';
import { formatClock, t, tf } from '@/lib/i18n';
import {
  type BandBadge, type Dose, type ElderStats, type Member, dialable, elderDoses, initials, withLiveHeartRate, withLiveSkin,
} from '@/lib/elderHome';
import { colors, elderType, radius, textStyle, touch } from '@/theme/tokens';

export default function ElderHome() {
  const router = useRouter();
  const qc = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);

  const onTab = (key: TabKey) => {
    if (key === 'rafiq') router.push('/rafiq-chat');
    if (key === 'circle') router.push('/(elder)/circle');
    if (key === 'more') router.push('/(elder)/more');
  };

  const doses = useTodayDoses(userId);
  const plan = useMemo(() => elderDoses(doses.data ?? [], Date.now()), [doses.data]);

  const respond = useMutation({
    mutationFn: async (p: { id: number; status: 'done' | 'snoozed' }) => {
      // "remind me" reminds again later (step32e); "took it" answers the dose.
      const { error } = p.status === 'snoozed'
        ? await supabase.rpc('reminder_snooze', { p_event_id: p.id, p_kind: 'later' })
        : await supabase.rpc('reminder_event_respond', { p_event_id: p.id, p_status: p.status, p_notes: null });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['elder-home-doses', userId] }),
  });

  const stats = useElderStats(userId);
  const circle = useCircleCorners(userId);
  // A band connected over Bluetooth on THIS phone: the badge follows the live connection,
  // not "a band reading in the last 3 h" (that stayed "connected" with Bluetooth off).
  const liveBandId = useBand((b) => b.deviceId);
  const liveBandConn = useBand((b) => b.conn);
  const liveHr = useBand((b) => b.lastHr);
  const liveSkin = useBand((b) => b.lastSkin);
  const statsShown = withLiveSkin(withLiveHeartRate(
    stats.data && liveBandId
      ? { ...stats.data, band: liveBandConn === 'connected' ? ({ kind: 'connected' } as const) : ({ kind: 'silent' } as const) }
      : stats.data ?? null,
    liveHr,
  ), liveSkin);
  // First open: ask for location (with Salem's explanation); while it's off, one line + a button.
  const location = useElderLocation(true);
  const name = useAuthStore((s) => (s.user?.user_metadata as { full_name?: string } | undefined)?.full_name ?? null);

  // The bell's dot (same count and cache as Profile's Notifications row).
  const unread = useQuery({
    queryKey: ['unread', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await supabase.rpc('unread_notification_count', { p_elder_id: userId });
      return (data as number | null) ?? 0;
    },
  });

  return (
    <ElderHomeView
      name={name}
      unread={unread.data ?? 0}
      onBell={() => router.push('/notifications')}
      onMessages={() => router.push('/messages')}
      onEditMeds={() => router.push('/medicines')}
      onHeartRate={() => router.push('/heart-rate')}
      onActivity={() => router.push('/activity')}
      onBand={() => router.push('/band')}
      plan={plan}
      dosesLoaded={doses.isFetched}
      stats={statsShown}
      caregiver={circle.data?.caregiver ?? null}
      doctor={circle.data?.doctor ?? null}
      busy={respond.isPending}
      onTook={(id) => respond.mutate({ id, status: 'done' })}
      onRemind={(id) => respond.mutate({ id, status: 'snoozed' })}
      onTab={onTab}
      locationOff={location.locationOff}
      onLocationSettings={location.openLocationSettings}
    />
  );
}

export type ElderHomeProps = {
  plan: ReturnType<typeof elderDoses>;
  dosesLoaded: boolean;
  stats: ElderStats | null;
  caregiver: Member | null;
  doctor: Member | null;
  busy: boolean;
  onTook: (id: number) => void;
  onRemind: (id: number) => void;
  onTab: (key: TabKey) => void;
  /** Location is off for this phone: show "Turn on location…" with a button to the phone's settings. */
  locationOff?: boolean;
  onLocationSettings?: () => void;
  /** The elder's name (the avatar's initial). */
  name?: string | null;
  /** ✎ and Edit: the Medicines screen. */
  onEditMeds?: () => void;
  /** The heart-rate card: Heart Rate Trends. */
  onHeartRate?: () => void;
  /** The activity card: Activity Trends. */
  onActivity?: () => void;
  /** The band badge → the elder's band screen. */
  onBand?: () => void;
  /** Unread notifications (the bell's dot). */
  unread?: number;
  onBell?: () => void;
  onMessages?: () => void;
};

/** The screen itself, data in, events out — also rendered by the emulator-only design preview. */
export function ElderHomeView({ plan, dosesLoaded, stats: s, caregiver, doctor, busy, onTook, onRemind, onTab, locationOff, onLocationSettings, name, onEditMeds, onHeartRate, onActivity, onBand, unread, onBell, onMessages }: ElderHomeProps) {
  const call = (phone: string | null) => phone && void Linking.openURL(`tel:${phone}`);
  const caregiverPhone = dialable(caregiver?.phone_e164);
  const doctorPhone = dialable(doctor?.phone_e164);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.logoRow}>
          {SHOW_HOME_AVATAR ? <View style={styles.meAvatar}><Avatar displayName={name ?? null} size={40} /></View> : null}
          <Pressable onPress={onBell} style={styles.bell} accessibilityRole="button" accessibilityLabel={t('more.notifications')} hitSlop={6}>
            <BellIcon dot={(unread ?? 0) > 0} />
          </Pressable>
          <Pressable onPress={onMessages} style={styles.bubble} accessibilityRole="button" accessibilityLabel={t('messages.title')} hitSlop={{ top: 10, bottom: 10, left: 4, right: 12 }}>
            <MessageCircleIcon size={28} color={colors.textInverse} width={1.5} />
          </Pressable>
          <Image source={require('@/assets/brand/wordmark-white.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="Salem" />
        </View>

        <View style={styles.sosRow}>
          <SosButton variant="pill" />
          {s && s.band.kind !== 'none' ? (
            <Pressable onPress={onBand} disabled={!onBand} accessibilityRole="button" style={[styles.badge, s.band.kind !== 'connected' && styles.badgeNeutral]}>
              <Text maxScale={1.35} style={[styles.badgeText, s.band.kind !== 'connected' && styles.badgeTextNeutral]}>
                {bandLine(s.band)}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {locationOff ? (
          <View style={styles.locLine}>
            <Text style={styles.locText}>{t('locPrompt.homeLine')}</Text>
            <Pressable
              onPress={onLocationSettings}
              style={styles.locButton}
              accessibilityRole="button"
              accessibilityLabel={t('locPrompt.homeButton')}
              hitSlop={8}
            >
              <Text style={styles.locButtonText}>{t('locPrompt.homeButton')}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.stats}><VitalCards stats={s} side={EDGE} onHeartRate={onHeartRate} onActivity={onActivity} stepGoal /></View>

        <View style={styles.sectionRow}>
          <Text style={styles.sectionTitle}>{t('eh.medsTitle')}</Text>
          <Pressable onPress={onEditMeds} accessibilityRole="button" accessibilityLabel={t('eh.editMeds')} hitSlop={10}
            style={({ pressed }) => pressed && styles.pressed}>
            <Feather name="edit" size={32} color={colors.textInverse} />
          </Pressable>
        </View>
        <View style={styles.doses}>
          <View style={styles.checklist}>
            <View style={styles.checkHead}>
              <View style={styles.checkHeadText}>
                <Text style={styles.checkTitle}>{t('eh.checklist')}</Text>
                <Text style={styles.checkSub}>
                  {plan.doses.length
                    ? tf('eh.confirmed', { done: plan.doses.filter((d) => d.state === 'taken').length, total: plan.doses.length })
                    : dosesLoaded ? t('eh.noMeds') : t('common.loading')}
                </Text>
              </View>
              <Pressable onPress={onEditMeds} style={({ pressed }) => [styles.editBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={t('eh.editMeds')}>
                <Text style={styles.editText}>{t('eh.edit')}</Text>
              </Pressable>
            </View>
            {plan.doses.map((d) => (
              <Fragment key={d.id}>
                <View style={styles.divider} />
                <DoseRow dose={d} busy={busy} onTook={() => onTook(d.id)} />
              </Fragment>
            ))}
          </View>
          {plan.allTaken ? (
            <View style={styles.allTaken}>
              <DoubleCheckIcon />
              <Text style={styles.allTakenText}>{t('eh.allTaken')}</Text>
            </View>
          ) : null}
        </View>

        {plan.ask ? (
          <View style={styles.askCard}>
            <Text style={styles.askText}>{plan.ask.title ? tf('eh.ask', { name: plan.ask.title }) : t('eh.askGeneric')}</Text>
            <Pressable
              onPress={() => onTook(plan.ask!.id)}
              disabled={busy}
              style={({ pressed }) => [styles.btn, styles.btnPrimary, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.btnPrimaryText}>{t('eh.tookIt')}</Text>
            </Pressable>
            <Pressable
              onPress={() => onRemind(plan.ask!.id)}
              disabled={busy}
              style={({ pressed }) => [styles.btn, styles.btnSecondary, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.btnSecondaryText}>{t('eh.remindMe')}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.circleHeading}>
          <Text style={styles.pageTitle}>{t('eh.circleTitle')}</Text>
          <Text style={styles.circleSub}>{t('eh.circleSub')}</Text>
        </View>
        <CareCircle
          band={s?.band ?? { kind: 'none' }}
          caregiver={caregiver}
          doctor={doctor}
        />

        {SHOW_CALL_BUTTONS && caregiverPhone ? (
          <Pressable onPress={() => call(caregiverPhone)} style={({ pressed }) => [styles.callBtn, styles.callWhite, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.callText}>{t('eh.callCaregiver')}</Text>
            <PhoneIcon />
          </Pressable>
        ) : null}
        {SHOW_CALL_BUTTONS && doctorPhone ? (
          <Pressable onPress={() => call(doctorPhone)} style={({ pressed }) => [styles.callBtn, styles.callLavender, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.callText}>{t('eh.callDoctor')}</Text>
            <PhoneIcon />
          </Pressable>
        ) : null}
      </ScrollView>
      <TabBar active="home" onSelect={onTab} tabs={TABS_FOR.elder} />
    </SafeAreaView>
  );
}

/** A checklist row: name, "8:00 AM · 1 tablet after breakfast", and the dose's state —
 *  "Taken · 8:05 AM", a "Took it" button while it is due, "Upcoming", "Not taken" / "Not marked". */
function DoseRow({ dose, busy, onTook }: { dose: Dose; busy: boolean; onTook: () => void }) {
  const line = dose.notes ? `${formatClock(dose.at)} · ${dose.notes}` : formatClock(dose.at);
  return (
    <View style={styles.doseRow}>
      <View style={styles.doseDetails}>
        <Text style={styles.doseTitle}>{dose.title || t('eh.askGeneric')}</Text>
        <Text style={styles.doseCaption}>{line}</Text>
      </View>
      {dose.state === 'taken' ? (
        <Text style={[styles.chip, styles.chipTaken]}>{dose.takenAt ? tf('eh.takenAtChip', { time: formatClock(dose.takenAt) }) : t('eh.takenChip')}</Text>
      ) : dose.state === 'due' ? (
        <Pressable onPress={onTook} disabled={busy} style={({ pressed }) => [styles.rowBtn, pressed && styles.pressed]} accessibilityRole="button"
          accessibilityLabel={dose.title ? tf('eh.ask', { name: dose.title }) : t('eh.askGeneric')}>
          <Text style={styles.rowBtnText}>{t('eh.rowTookIt')}</Text>
        </Pressable>
      ) : (
        <Text style={[styles.chip, styles.chipLater]}>
          {t(dose.state === 'later' ? 'eh.upcoming' : dose.state === 'skipped' ? 'eh.skippedChip' : 'eh.missedChip')}
        </Text>
      )}
    </View>
  );
}

/** The three-way care circle (design: 352×318 card, positions from the frame). Also on the
 *  elder's Care Circle tab (187:780), which gives its own width and navy lines. */
export function CareCircle({ band, caregiver, doctor, width: fixedW, lineColor }: { band: BandBadge; caregiver: Member | null; doctor: Member | null; width?: number; lineColor?: string }) {
  const { width } = useWindowDimensions();
  const cardW = fixedW ?? width - 2 * EDGE;
  const dx = (cardW - 352) / 2;   // the design's coordinates are for a 352-wide card
  return (
    <View style={[styles.circleCard, { width: cardW }]}>
      <View style={[styles.abs, { left: 93 + dx, top: 125 }]}><CareTriangle color={lineColor} /></View>
      <View style={[styles.abs, styles.elderNode, { left: 112 + dx, top: 8 }]}>
        <Text style={styles.youText}>{t('eh.you')}</Text>
        {band.kind === 'connected' || band.kind === 'hc_sync'
          ? <Text style={[styles.youBand, band.kind === 'hc_sync' && styles.youBandNeutral]} numberOfLines={1}>{bandLine(band)}</Text>
          : <View style={styles.youBandSpace} />}
        <View style={[styles.avatar, styles.avatarYou]}>
          <Text maxScale={1} style={styles.avatarText}>{t('eh.you')}</Text>
        </View>
      </View>
      <View style={[styles.abs, styles.centre, { left: 141 + dx, top: 161 }]}>
        <Text style={styles.centreText}>{t('eh.centre')}</Text>
      </View>
      <Corner left={8 + dx} member={caregiver} fallbackInitial={t('eh.caregiverInitial')} empty={t('eh.noCaregiver')} tint={colors.sky} />
      <Corner left={212 + dx} member={doctor} fallbackInitial={t('eh.doctorInitial')} empty={t('eh.noDoctor')} tint={colors.lavender} />
    </View>
  );
}

function Corner({ left, member, fallbackInitial, empty, tint }: { left: number; member: Member | null; fallbackInitial: string; empty: string; tint: string }) {
  return (
    <View style={[styles.abs, styles.cornerNode, { left, top: 212 }]}>
      <View style={[styles.avatar, { backgroundColor: tint }]}>
        <Text maxScale={1} style={styles.avatarText}>{member ? initials(member.display_name, fallbackInitial) : fallbackInitial}</Text>
      </View>
      <Text style={styles.memberName} numberOfLines={1}>{member?.display_name || empty}</Text>
    </View>
  );
}

const NAVY = '#1a237e';
const SLATE = '#4c5671';

// Every block has the same space at its left and right (Adam, 14 Dec 2026; the frame's
// blocks were a few px off centre).
const EDGE = 16;

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  scroll: { paddingBottom: 24 },
  pressed: { opacity: 0.9 },
  abs: { position: 'absolute' },

  // Frame 187:1234 (14 Dec): avatar 40 at (27, 96) · bell 36 at (86, 103) · message bubble
  // 35 × 28 at (133, 108) · wordmark 187 × 67 at (218, 87), running off the right edge.
  logoRow: { height: 92, marginTop: 24 },
  meAvatar: { position: 'absolute', left: 27, top: 25 },
  bell: { position: 'absolute', left: SHOW_HOME_AVATAR ? 86 : EDGE, top: 32, width: 36, height: 36, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  bubble: { position: 'absolute', left: SHOW_HOME_AVATAR ? 133 : EDGE + 47, top: 37, width: 35, height: 28, alignItems: 'center', justifyContent: 'center' },
  logo: { position: 'absolute', right: -12, top: 16, width: 187, height: 67 },

  sosRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingHorizontal: EDGE },
  badge: { marginTop: 9, backgroundColor: colors.mint, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 },
  badgeNeutral: { backgroundColor: colors.lavender },
  badgeText: { ...textStyle(elderType.badge), color: colors.mintInk },
  badgeTextNeutral: { color: colors.inkMuted },

  locLine: {
    flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: EDGE, marginTop: 18,
    backgroundColor: colors.surface, borderRadius: radius.stat, paddingVertical: 12, paddingHorizontal: 16,
  },
  locText: { ...textStyle(elderType.body), color: colors.ink, flex: 1 },
  locButton: { backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 18, minHeight: touch.elderMin, justifyContent: 'center' },
  locButtonText: { ...textStyle(elderType.body), color: colors.textInverse, fontWeight: '600' },

  stats: { marginTop: 43 },   // the variant frame 187:1132: cards at 243

  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 21, paddingHorizontal: EDGE, marginTop: 22 },
  sectionTitle: { ...textStyle(elderType.sectionTitle), color: colors.textInverse, flexShrink: 1 },
  doses: { paddingHorizontal: EDGE, gap: 18, marginTop: 3 },
  checklist: { backgroundColor: colors.surface, borderRadius: 16, padding: 15, gap: 12 },
  checkHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkHeadText: { flex: 1, gap: 3 },
  checkTitle: { ...textStyle({ size: 18, line: 23, weight: 700 }), color: NAVY },
  checkSub: { ...textStyle({ size: 12, line: 16, weight: 500 }), color: SLATE },
  editBtn: { minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', paddingHorizontal: 12, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  editText: { ...textStyle({ size: 13, line: 17, weight: 600 }), color: NAVY },
  divider: { height: 1, backgroundColor: '#e8eaf6' },
  doseRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  doseDetails: { flex: 1, gap: 3 },
  doseTitle: { ...textStyle({ size: 15, line: 20, weight: 700 }), color: '#151934' },
  doseCaption: { ...textStyle({ size: 12, line: 16, weight: 400 }), color: SLATE },
  chip: { ...textStyle({ size: 11, line: 14, weight: 600 }), borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  chipTaken: { backgroundColor: '#ebffee', color: '#02542d' },
  chipLater: { backgroundColor: '#e8eaf6', color: NAVY },
  rowBtn: { minHeight: 48, borderRadius: 12, backgroundColor: NAVY, paddingHorizontal: 12, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  rowBtnText: { ...textStyle({ size: 13, line: 17, weight: 600 }), color: colors.textInverse },
  allTaken: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.mint, borderRadius: radius.stat, padding: 16, minHeight: 88 },
  allTakenText: { ...textStyle(elderType.body), color: colors.mintInk, flex: 1 },

  askCard: { backgroundColor: colors.surface, borderRadius: radius.panel, padding: 20, gap: 12, marginHorizontal: EDGE, marginTop: 49 },
  askText: { ...textStyle(elderType.question), color: colors.ink },
  btn: { borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10 },
  btnPrimary: { backgroundColor: colors.primary, minHeight: 72 },
  btnPrimaryText: { ...textStyle(elderType.actionLarge), color: colors.textInverse },
  btnSecondary: { backgroundColor: colors.lavender, minHeight: touch.elderMin },
  btnSecondaryText: { ...textStyle(elderType.action), color: colors.primary },

  circleHeading: { paddingTop: 18, paddingBottom: 20, paddingHorizontal: EDGE, gap: 12, marginTop: 23 },
  pageTitle: { ...textStyle(elderType.pageTitle), color: colors.textInverse },
  circleSub: { ...textStyle(elderType.caption), color: colors.textInverse },
  circleCard: { height: 318, alignSelf: 'center', backgroundColor: colors.surface, borderRadius: radius.panel },
  elderNode: { width: 128, alignItems: 'center', gap: 1 },
  youText: { ...textStyle(elderType.you), color: colors.ink },
  youBand: { ...textStyle({ size: 12, line: 20, weight: 400 }), color: colors.mintInk },
  youBandNeutral: { color: colors.inkMuted },
  youBandSpace: { height: 20 },
  centre: { width: 70, height: 70, borderRadius: 35, backgroundColor: colors.sky, alignItems: 'center', justifyContent: 'center' },
  centreText: { ...textStyle(elderType.centre), color: colors.primary },
  cornerNode: { width: 132, alignItems: 'center', gap: 1 },
  avatar: { width: 66, height: 66, borderRadius: 33, borderWidth: 3, borderColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  avatarYou: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.lavender },
  avatarText: { ...textStyle(elderType.avatarInitial), color: colors.primary },
  memberName: { ...textStyle(elderType.memberName), color: colors.ink, textAlign: 'center' },

  callBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 72,
    borderRadius: radius.button, paddingHorizontal: 18, paddingVertical: 10, marginHorizontal: EDGE, marginTop: 20,
  },
  callWhite: { backgroundColor: colors.surface },
  callLavender: { backgroundColor: colors.lavender },
  callText: { ...textStyle(elderType.actionLarge), color: colors.primary },
});
