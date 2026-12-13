// The elder's Care Circle tab — Figma "Elder CareCircle" (187:780).
//   back · wordmark · "Your Care Circle" · status badges (updated at · n members)
//   the three-way circle card (same card as the elder home) · Call Caregiver / Call Doctor
//   "You control who sees your data" + Manage sharing (scrolls to the switches)
//   "Suggest sharing access": Band readings and Location during SOS are real switches on the
//   family members' permission columns (can_read_health / can_read_location; the elder owns
//   these rows, RLS ccm_write). Medication confirmations and help requests always go to the
//   circle (no switch exists for them on the server), Rafiq chats are always private.
//   Doctors are never changed here.
//   "Invite a member" → the add-a-member code screen.
import { useRef, useState } from 'react';
import { Feather } from '@react-native-vector-icons/feather';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/navigation/router';
import { TabBar, TABS_FOR, type TabKey } from '@/components/dashboard';
import { FrameHeader } from '@/components/FrameHeader';
import { Toggle } from '@/components/Toggle';
import { CareCircle } from '@/app/(elder)/index';
import { supabase } from '@/lib/supabase';
import { confirm } from '@/lib/confirm';
import { useCircleCorners, useElderStats } from '@/lib/elderHomeData';
import { useBand } from '@/lib/bandBle';
import { useAuthStore } from '@/stores/authStore';
import { type BandBadge, type Member, dialable } from '@/lib/elderHome';
import { FAMILY_ROLES, type CircleMember, type Sharing, sharing } from '@/lib/elderCircle';
import { formatClock, t, tf } from '@/lib/i18n';
import { colors, fontFor, radius } from '@/theme/tokens';

type Row = CircleMember & { circle_id: string };

export default function ElderCircleScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);
  const name = useAuthStore((s) => (s.user?.user_metadata as { full_name?: string } | undefined)?.full_name ?? null);

  const members = useQuery({
    queryKey: ['elder-circle-members', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('care_circle_members')
        .select('circle_id, user_id, member_role, can_read_health, can_read_location, care_circles!inner(elder_id)')
        .eq('care_circles.elder_id', userId!)
        .eq('status', 'active');
      if (error) throw error;
      return (data ?? []) as unknown as Row[];
    },
  });
  const corners = useCircleCorners(userId);
  const stats = useElderStats(userId);
  const liveBandId = useBand((b) => b.deviceId);
  const liveConn = useBand((b) => b.conn);
  const band: BandBadge = liveBandId
    ? (liveConn === 'connected' ? { kind: 'connected' } : { kind: 'silent' }) as BandBadge
    : stats.data?.band ?? ({ kind: 'none' } as BandBadge);

  const set = useMutation({
    mutationFn: async (p: { column: 'can_read_health' | 'can_read_location'; value: boolean }) => {
      const circleId = members.data?.[0]?.circle_id;
      if (!circleId) return;
      const { error } = await supabase
        .from('care_circle_members')
        .update({ [p.column]: p.value })
        .eq('circle_id', circleId)
        .in('member_role', FAMILY_ROLES as unknown as string[]);
      if (error) throw error;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['elder-circle-members', userId] });
    },
  });

  const onTab = (key: TabKey) => {
    if (key === 'home') router.push('/(elder)');
    if (key === 'rafiq') router.push('/rafiq-chat');
    if (key === 'more') router.push('/(elder)/more');
  };

  return (
    <ElderCircleView
      name={name}
      band={band}
      caregiver={corners.data?.caregiver ?? null}
      doctor={corners.data?.doctor ?? null}
      share={members.data ? sharing(members.data) : null}
      updatedAt={members.dataUpdatedAt || null}
      busy={set.isPending}
      onHealth={(v) => set.mutate({ column: 'can_read_health', value: v })}
      onLocation={(v) => set.mutate({ column: 'can_read_location', value: v })}
      onInvite={() => router.push('/link/add')}
      onBack={() => router.push('/(elder)')}
      onTab={onTab}
    />
  );
}

export type ElderCircleProps = {
  name: string | null;
  band: BandBadge;
  caregiver: Member | null;
  doctor: Member | null;
  /** null while loading. */
  share: Sharing | null;
  updatedAt: number | null;
  busy: boolean;
  onHealth: (on: boolean) => void;
  onLocation: (on: boolean) => void;
  onInvite: () => void;
  onBack: () => void;
  onTab: (key: TabKey) => void;
};

export function ElderCircleView({ name, band, caregiver, doctor, share, updatedAt, busy, onHealth, onLocation, onInvite, onBack, onTab }: ElderCircleProps) {
  const scroll = useRef<ScrollView>(null);
  const [sharingY, setSharingY] = useState(0);
  const [cardW, setCardW] = useState(0);
  const call = (phone: string | null) => phone && void Linking.openURL(`tel:${phone}`);
  const caregiverPhone = dialable(caregiver?.phone_e164);
  const doctorPhone = dialable(doctor?.phone_e164);
  const noFamily = !share || share.family === 0;
  const anyShared = !!share && (share.health === true || share.location === true);
  const who = name?.trim().split(/\s+/)[0] || t('ec.you');

  // Turning sharing off asks first; turning it on is immediate.
  const ask = (on: boolean, title: string, run: (v: boolean) => void) => {
    if (on) return run(true);
    confirm({ title, message: t('ec.stopMsg'), confirmLabel: t('ec.stop'), cancelLabel: t('link.cancel'), destructive: true, onConfirm: () => run(false) });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView ref={scroll} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <FrameHeader size="large" onBack={onBack} />
        <Text style={styles.title} accessibilityRole="header">{t('ec.title')}</Text>

        <View style={styles.badges}>
          {updatedAt ? (
            <View style={[styles.badge, styles.badgeLight]}>
              <Text style={[styles.badgeText, { color: SLATE }]}>{tf('ec.updatedAt', { time: formatClock(updatedAt) })}</Text>
            </View>
          ) : null}
          {share ? (
            <View style={[styles.badge, styles.badgeLav]}>
              <Text style={[styles.badgeText, { color: NAVY }]}>
                {tf('ec.members', { n: share.count })} · {anyShared ? t('ec.sharingOn') : t('ec.sharingOff')}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.circleWrap} onLayout={(e) => setCardW(e.nativeEvent.layout.width)}>
          {cardW ? <CareCircle band={band} caregiver={caregiver} doctor={doctor} width={cardW - 8} lineColor={NAVY} /> : <View style={styles.circleSpace} />}
          <Text style={styles.caption}>{t('ec.caption')}</Text>
        </View>

        <View style={styles.calls}>
          <Pressable disabled={!caregiverPhone} onPress={() => call(caregiverPhone)} style={({ pressed }) => [styles.callBtn, !caregiverPhone && styles.off, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ disabled: !caregiverPhone }}>
            <Text style={styles.callText}>{t('ec.callCaregiver')}</Text>
          </Pressable>
          <Pressable disabled={!doctorPhone} onPress={() => call(doctorPhone)} style={({ pressed }) => [styles.callBtn, !doctorPhone && styles.off, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ disabled: !doctorPhone }}>
            <Text style={styles.callText}>{t('ec.callDoctor')}</Text>
          </Pressable>
        </View>

        <View style={styles.summary}>
          <Text style={styles.summaryTitle}>{t('ec.controlTitle')}</Text>
          <Text style={styles.summaryBody}>{t('ec.controlBody')}</Text>
          <Pressable onPress={() => scroll.current?.scrollTo({ y: sharingY, animated: true })} style={({ pressed }) => [styles.manage, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.manageText}>{t('ec.manage')}</Text>
          </Pressable>
        </View>

        <View style={styles.content} onLayout={(e) => setSharingY(e.nativeEvent.layout.y)}>
          <Text style={styles.sectionTitle}>{t('ec.suggest')}</Text>
          <View style={styles.card}>
            <ShareRow icon="activity" title={t('ec.band')} sub={t('ec.bandSub')}
              right={<Toggle label={t('ec.band')} value={share?.health === true} disabled={noFamily || busy} onChange={(v) => ask(v, t('ec.band'), onHealth)} />} />
            <ShareRow icon="check-square" title={t('ec.meds')} sub={t('ec.medsSub')} right={<Toggle label={t('ec.meds')} value onChange={() => Alert.alert(t('ec.meds'), t('ec.medsAlways'))} />} />
            <ShareRow icon="bell" title={t('ec.help')} sub={t('ec.helpSub')} right={<Toggle label={t('ec.help')} value onChange={() => Alert.alert(t('ec.help'), t('ec.helpAlways'))} />} />
            <ShareRow icon="map-pin" title={t('ec.location')} sub={share?.location ? t('ec.locationOnSub') : t('ec.locationSub')}
              right={<Toggle label={t('ec.location')} value={share?.location === true} disabled={noFamily || busy} onChange={(v) => ask(v, t('ec.location'), onLocation)} />} />
            <ShareRow icon="message-circle" title={t('ec.rafiq')} sub={tf('ec.rafiqSub', { name: who })} right={<Text style={styles.private}>{t('ec.private')}</Text>} />
            {noFamily && share ? <Text style={styles.note}>{t('ec.noFamily')}</Text> : null}
          </View>
          <Pressable onPress={onInvite} style={({ pressed }) => [styles.invite, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.inviteText}>{t('ec.invite')}</Text>
            <Feather name="send" size={18} color={colors.surface} />
          </Pressable>
        </View>
      </ScrollView>
      <TabBar active="circle" onSelect={onTab} tabs={TABS_FOR.elder} />
    </SafeAreaView>
  );
}

function ShareRow({ icon, title, sub, right }: { icon: React.ComponentProps<typeof Feather>['name']; title: string; sub: string; right: React.ReactNode }) {
  return (
    <View style={styles.row}>
      {right}
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{sub}</Text>
      </View>
      <View style={styles.rowIcon}><Feather name={icon} size={20} color={NAVY} /></View>
    </View>
  );
}

const NAVY = '#1a237e';
const SLATE = '#4c5671';
const INK = '#151934';

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  scroll: { paddingBottom: 24 },
  pressed: { opacity: 0.9 },
  off: { opacity: 0.5 },

  // Frame 187:780: title Inter 700 36/1.6 at (23, 189); badges row at (18, 247).
  title: { marginLeft: 23, marginTop: 56, fontFamily: fontFor(700), fontSize: 36, lineHeight: 58, color: colors.textInverse, textAlign: 'left' },
  badges: { flexDirection: 'row', gap: 6, marginLeft: 18, width: 360 },
  badge: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: colors.surface },
  badgeLight: { backgroundColor: '#f5f7ff' },
  badgeLav: { backgroundColor: '#e8eaf6' },
  badgeText: { fontFamily: fontFor(600), fontSize: 11, lineHeight: 18 },

  // Circle card at (17, 306) w358, r24, p8; caption under the triangle.
  circleSpace: { height: 318 },
  circleWrap: { marginTop: 32, marginHorizontal: 17, backgroundColor: colors.surface, borderRadius: 24, paddingHorizontal: 4, paddingVertical: 8, alignItems: 'center' },
  caption: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: NAVY, textAlign: 'center', paddingBottom: 8 },

  // Calls at (19, 711) w351 gap 8.
  calls: { flexDirection: 'row', gap: 8, marginTop: 41, marginStart: 19, width: 351 },
  callBtn: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  callText: { fontFamily: fontFor(600), fontSize: 14, color: NAVY },

  // Permissions summary at (11, 792) w351.
  summary: { marginTop: 33, marginStart: 11, width: 351, backgroundColor: '#e8eaf6', borderRadius: 16, padding: 16, gap: 8 },
  summaryTitle: { fontFamily: fontFor(700), fontSize: 18, lineHeight: 26, color: NAVY, textAlign: 'left' },
  summaryBody: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 22, color: INK, textAlign: 'left' },
  manage: { minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center' },
  manageText: { fontFamily: fontFor(600), fontSize: 14, color: NAVY },

  // Screen content at top 962, px 24, gap 18.
  content: { marginTop: 18, paddingHorizontal: 24, gap: 18 },
  sectionTitle: { fontFamily: fontFor(700), fontSize: 20, lineHeight: 30, color: colors.textInverse, textAlign: 'left' },
  card: { backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 17 },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27, color: INK, textAlign: 'left' },
  rowSub: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: SLATE, textAlign: 'left' },
  rowIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center' },
  private: { width: 48, fontFamily: fontFor(600), fontSize: 13, color: NAVY, textAlign: 'center' },
  note: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 19, color: SLATE, textAlign: 'left' },
  invite: { minHeight: 60, borderRadius: 16, backgroundColor: NAVY, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  inviteText: { fontFamily: fontFor(600), fontSize: 17, color: colors.surface },
});
