// "Profile settings" — Figma 199:395 (14 Dec 2026), opened by the tab bar's Profile tab.
//   person card (Edit profile and phone number) · Language and accessibility · Band and
//   notifications · Privacy and security · more · Salem Smart Band · Help and account
// It took the place of the More menu. The old menu's other rows are in the "more" section's
// second card, hidden at the founder's request (lib/hiddenUi). One screen for the three roles; each sees only its own rows.
//
// Honest on purpose (the frame's text is sample copy):
//   • "Phone verified" shows only when the account's phone really was confirmed by a code.
//   • The two notification switches are the phone's real permission: Salem has no separate
//     on/off for medicine reminders on the server, so both follow the same switch, and
//     turning off opens the phone's own settings page.
//   • No "Last reviewed" date and no band shop exist yet; the band button says so.
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@react-native-vector-icons/feather';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@/navigation/router';
import { Avatar } from '@/components/Avatar';
import { RoleTabBar } from '@/components/dashboard';
import { FrameHeader } from '@/components/FrameHeader';
import { BandIcon, LanguagesIcon, ShieldCheckIcon } from '@/components/icons';
import { BigButton, DetailRow, Divider, SectionTitle, SparkleRow, WhiteCard } from '@/components/profileParts';
import { Toggle } from '@/components/Toggle';
import { APP_VERSION } from '@/lib/appVersion';
import { syncState, useBandStatus } from '@/lib/band';
import { useBand } from '@/lib/bandBle';
import { confirm } from '@/lib/confirm';
import { formatClock, getLocale, t, tf } from '@/lib/i18n';
import { SHOW_HEALTH_IN_PRIVACY, SHOW_OWN_BAND, SHOW_OLD_MORE_ROWS } from '@/lib/hiddenUi';
import { elderIdsIManage } from '@/lib/medicines';
import { pushPermission, requestPushPermission } from '@/lib/oneSignal';
import { prettyPhone } from '@/lib/phone';
import { PRIVACY_UPDATED } from '@/lib/privacyPolicy';
import { supabase } from '@/lib/supabase';
import { useSelfProfile } from '@/lib/useSelfProfile';
import { useA11y } from '@/stores/a11yStore';
import { useAuthStore } from '@/stores/authStore';
import { colors, fontFor, radius } from '@/theme/tokens';

type Role = 'elder' | 'family' | 'doctor';

/** "Large text (125%)" */
export function textSizeLabel(scale: number): string {
  const n = Math.round(scale * 100);
  return tf(n <= 100 ? 'la.sizeNormal' : n >= 150 ? 'la.sizeXl' : 'la.sizeLarge', { n });
}

/** The phone's real notification permission; re-read when Salem comes back to the front. */
function usePush() {
  const me = useAuthStore((s) => s.user?.id);
  const [on, setOn] = useState<boolean | null>(null);
  const refresh = useCallback(() => pushPermission().then((v) => { setOn(v); return v; }), []);
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void refresh(); });
    return () => sub.remove();
  }, [refresh]);
  const openPhone = () => Alert.alert(t('pf.pushTitle'), t('pf.pushOff'), [
    { text: t('link.cancel'), style: 'cancel' },
    { text: t('yb.openSettings'), onPress: () => void Linking.openSettings() },
  ]);
  const change = async (next: boolean) => {
    if (!next) return openPhone();
    if (me) await requestPushPermission(me);
    if ((await refresh()) !== true) openPhone();   // refused before: only the phone's page can turn it on
  };
  return { on: on === true, change: (next: boolean) => void change(next) };
}

export function ProfileSettings({ role }: { role: Role }) {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const me = user?.id;
  const elder = role === 'elder';
  const self = useSelfProfile();
  const scale = useA11y((s) => s.prefs.text_scale);
  const push = usePush();

  const unread = useQuery({
    queryKey: elder ? ['unread', me] : ['unread'],
    enabled: !!me,
    queryFn: async () => {
      const { data } = await supabase.rpc('unread_notification_count', elder ? { p_elder_id: me } : undefined);
      return (data as number | null) ?? 0;
    },
  });
  // Medicines and health history: the elder, or the primary caretaker (founder, 2026-11-04).
  const manages = useQuery({
    queryKey: ['medicine_elders', me, false],
    enabled: !!me && role === 'family',
    queryFn: () => elderIdsIManage(me!, false),
  });
  const managesMeds = elder || (manages.data ?? []).length > 0;
  const approved = useQuery({
    queryKey: ['profile-approved-members', me],
    enabled: !!me && elder,
    queryFn: async () => {
      const { data, error } = await supabase.from('care_circle_members')
        .select('user_id, care_circles!inner(elder_id)').eq('care_circles.elder_id', me!).eq('status', 'active');
      if (error) throw error;
      return (data ?? []).length;
    },
  });

  const name = self.data?.display_name?.trim() || (user?.user_metadata as { full_name?: string } | undefined)?.full_name || user?.email || '';
  const phone = self.data?.phone_e164 ?? null;
  const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');
  const verified = !!phone && !!user?.phone_confirmed_at && digits(user.phone) === digits(phone);

  const askSignOut = () => confirm({
    title: t('settings.signOutConfirmTitle'), confirmLabel: t('common.signOut'), cancelLabel: t('common.back'),
    destructive: true, onConfirm: signOut,
  });
  const policy = () => Alert.alert(t('pf.terms'), undefined, [
    { text: t('link.cancel'), style: 'cancel' },
    { text: t('auth.terms'), onPress: () => router.push('/legal/terms') },
    { text: t('auth.privacy'), onPress: () => router.push('/legal/privacy') },
  ]);
  const ownBand = () => Alert.alert(t('pf.ownBand'), t('pf.ownBandSoon'), elder
    ? [{ text: t('link.cancel'), style: 'cancel' }, { text: t('pf.openBand'), onPress: () => router.push('/band') }]
    : [{ text: t('link.ok') }]);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <FrameHeader size="profile" />
        <Text style={styles.title} accessibilityRole="header">{t('pf.title')}</Text>

        <WhiteCard>
          <View style={styles.person}>
            {self.data?.avatar_url
              ? <Avatar url={self.data.avatar_url} displayName={name} size={58} />
              : <View style={styles.initial}>{name.trim()
                  ? <Text maxScale={1} style={styles.initialText}>{[...name.trim()][0].toUpperCase()}</Text>
                  : <Feather name="user" size={26} color={colors.navyInk} />}</View>}
            <View style={styles.flex}>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.meta}>{phone ? `${prettyPhone(phone)} · ` : ''}{t(`pf.account.${role}`)}</Text>
              {verified ? <View style={styles.verified}><Text style={styles.verifiedText}>{t('pf.verified')}</Text></View> : null}
            </View>
          </View>
          <BigButton label={t('pf.edit')} onPress={() => router.push('/settings')} />
        </WhiteCard>

        <SectionTitle>{t('la.title')}</SectionTitle>
        <WhiteCard>
          <DetailRow icon={<LanguagesIcon size={22} />} title={t('pf.language')}
            sub={`${getLocale() === 'ar' ? 'العربية' : 'English'} · ${textSizeLabel(scale)}`} onPress={() => router.push('/accessibility')} />
          <Divider />
        </WhiteCard>

        <SectionTitle>{t(elder ? 'pf.bandSection' : 'pf.notifSection')}</SectionTitle>
        <WhiteCard>
          {elder ? <><BandRow onPress={() => router.push('/band')} /><Divider /></> : null}
          {role !== 'doctor' ? (
            <DetailRow icon={<Feather name="slash" size={20} color={colors.navyInk} />} title={t(elder ? 'pf.medReminders' : 'pf.medAlerts')}
              sub={push.on ? t(elder ? 'pf.medRemindersSub' : 'pf.medAlertsSub') : t('pf.offHere')}
              right={<Toggle label={t(elder ? 'pf.medReminders' : 'pf.medAlerts')} value={push.on} onChange={push.change} />} />
          ) : null}
          <DetailRow icon={<Feather name="bell" size={20} color={colors.navyInk} />} title={t('pf.circleNotif')}
            sub={push.on ? t('pf.circleNotifSub') : t('pf.offHere')}
            right={<Toggle label={t('pf.circleNotif')} value={push.on} onChange={push.change} />} />
        </WhiteCard>

        {role !== 'doctor' ? (
          <>
            <SectionTitle>{t('pf.privacy')}</SectionTitle>
            <WhiteCard>
              <DetailRow icon={<ShieldCheckIcon size={22} />} title={t('pf.sharing')}
                sub={elder ? (approved.data == null ? null : approved.data === 1 ? t('pf.approvedOne') : tf('pf.approved', { n: approved.data })) : t('pf.sharingFamily')}
                onPress={() => router.push(elder ? '/(elder)/circle' : '/(family)/circle')} />
              <Divider />
            </WhiteCard>
            {SHOW_HEALTH_IN_PRIVACY && managesMeds ? (
              <WhiteCard>
                <DetailRow icon={<ShieldCheckIcon size={22} />} title={t('more.health')} onPress={() => router.push('/health-history')} />
                <Divider />
              </WhiteCard>
            ) : null}
          </>
        ) : null}

        {role !== 'doctor' || SHOW_OLD_MORE_ROWS ? <View style={styles.moreTitle}><SectionTitle big>{t('pf.more')}</SectionTitle></View> : null}
        {managesMeds ? <SparkleRow title={t('more.health')} onPress={() => router.push('/health-history')} /> : null}
        {elder ? <SparkleRow title={t('more.rafiqFiles')} onPress={() => router.push('/rafiq-files')} /> : null}
        {role !== 'doctor' ? <SparkleRow title={t('dd.find')} onPress={() => router.push('/doctors')} /> : null}
        {/* The rest of the old More menu (not in the frame): hidden, see lib/hiddenUi. */}
        {SHOW_OLD_MORE_ROWS ? <WhiteCard>
          <MoreRow icon="message-circle" title={t('messages.title')} to="/messages" />
          {!elder ? <MoreRow icon="alert-triangle" title={t('more.alerts')} to={role === 'doctor' ? '/(doctor)/alerts' : '/(family)/alerts'} /> : null}
          <MoreRow icon="inbox" title={t('more.notifications')} badge={unread.data || undefined} to="/notifications" />
          {elder ? <MoreRow icon="clock" title={t('more.reminders')} to="/(elder)/reminders" /> : null}
          {managesMeds ? <MoreRow icon="plus-circle" title={t('more.medicines')} to="/medicines" /> : null}
          {elder ? <MoreRow icon="file-text" title={t('more.medications')} to="/(elder)/prescriptions" /> : null}
          {elder ? <MoreRow icon="heart" title={t('more.addReading')} to="/(elder)/vitals" /> : null}
          {role === 'family' ? <MoreRow icon="users" title={t('more.circle')} to="/(family)/circle" /> : null}
          {role === 'family' ? <MoreRow icon="clipboard" title={t('more.visits')} to="/(family)/visits" /> : null}
          {role !== 'doctor' ? <MoreRow icon="user-plus" title={t('more.addMember')} to="/link/add" /> : null}
          {role !== 'doctor' ? <MoreRow icon="log-in" title={t('more.beInvited')} to="/link/join" /> : null}
          <MoreRow icon="settings" title={t('common.settings')} to="/settings" />
        </WhiteCard> : null}

        {SHOW_OWN_BAND && role !== 'doctor' ? (
          <View style={styles.shop}>
            <View style={styles.shopRow}>
              <View style={styles.shopIcon}><BandIcon size={48} width={1} /></View>
              <View style={styles.flex}>
                <Text style={styles.shopTitle}>{t('pf.smartBand')}</Text>
                <Text style={styles.shopSub}>{t('pf.smartBandSub')}</Text>
              </View>
            </View>
            <BigButton kind="navy" label={t('pf.ownBand')} onPress={ownBand} />
          </View>
        ) : null}

        <View style={styles.helpTitle}><SectionTitle>{t('pf.help')}</SectionTitle></View>
        <WhiteCard>
          <DetailRow icon={<Feather name="file-text" size={20} color={colors.navyInk} />} title={t('pf.terms')}
            sub={tf('pf.updated', { date: getLocale() === 'ar' ? PRIVACY_UPDATED.ar : PRIVACY_UPDATED.en })} onPress={policy} />
          <DetailRow icon={<Feather name="info" size={20} color={colors.navyInk} />} title={t('pf.about')} sub={tf('pf.version', { v: APP_VERSION })}
            onPress={() => Alert.alert(t('pf.about'), `${tf('pf.version', { v: APP_VERSION })}\n\n${t('pf.disclaimer')}`)} />
          <Divider />
          <DetailRow danger icon={<Feather name="log-out" size={20} color={RED} />} title={t('common.signOut')} sub={t('pf.signOutSub')} onPress={askSignOut} />
        </WhiteCard>
        <Text style={styles.footer}>{t('pf.disclaimer')}</Text>
      </ScrollView>
      <RoleTabBar active="more" />
    </SafeAreaView>
  );
}

function MoreRow({ icon, title, to, badge }: { icon: React.ComponentProps<typeof Feather>['name']; title: string; to: string; badge?: number }) {
  const router = useRouter();
  return <DetailRow icon={<Feather name={icon} size={20} color={colors.navyInk} />} title={title} badge={badge} onPress={() => router.push(to)} />;
}

/** "Connected · 82% battery · Synced at 9:40 AM", from the band itself and its last upload. */
function BandRow({ onPress }: { onPress: () => void }) {
  const me = useAuthStore((s) => s.user?.id);
  const { conn, deviceId } = useBand();
  const status = useBandStatus(me);
  const s = status.data?.paired ? status.data : null;
  const last = s?.last_upload_at ?? s?.last_record_at ?? null;
  const connected = conn === 'connected' || (!!s && syncState(s) === 'fresh');
  const sub = !s && !deviceId
    ? (status.isLoading ? null : t('pf.bandNone'))
    : [t(connected ? 'pf.bandOn' : 'pf.bandOff'), s?.battery_pct != null ? tf('pf.bandBattery', { n: s.battery_pct }) : null,
       last ? tf('pf.bandSynced', { time: formatClock(new Date(last).getTime()) }) : null].filter(Boolean).join(' · ');
  return <DetailRow icon={<BandIcon size={20} />} title={s?.model || 'Salem Band S1'} sub={sub} onPress={onPress} />;
}

const RED = '#b32634';

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  scroll: { paddingBottom: 18, gap: 18 },
  flex: { flex: 1 },
  // Title Inter 700 36 at (33, 137).
  title: { marginTop: -3, marginBottom: 16, marginHorizontal: 33, fontFamily: fontFor(700), fontSize: 36, lineHeight: 58, color: colors.textInverse, textAlign: 'left' },
  // Person card (27, 229) w338: initial 58 at x 50, name 22, phone line 13, then the button.
  person: { minHeight: 84, flexDirection: 'row', alignItems: 'center', gap: 17, paddingLeft: 3 },
  initial: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.periwinkle, alignItems: 'center', justifyContent: 'center' },
  initialText: { fontFamily: fontFor(700), fontSize: 24, color: colors.navyInk },
  name: { fontFamily: fontFor(700), fontSize: 22, lineHeight: 36, color: colors.cardInk, textAlign: 'left' },
  meta: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.slateInk, textAlign: 'left' },
  verified: { alignSelf: 'flex-start', backgroundColor: '#eaf5f0', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 },
  verifiedText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: '#176b56' },
  moreTitle: { marginTop: -5 },
  // Salem Smart Band (30, 1729) w338.
  shop: { marginTop: 26, marginHorizontal: 27, backgroundColor: colors.periwinkle, borderRadius: 16, padding: 20, gap: 12 },
  shopRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  shopIcon: { marginTop: 10 },
  shopTitle: { fontFamily: fontFor(700), fontSize: 22, lineHeight: 36, color: colors.cardInk, textAlign: 'left' },
  shopSub: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 23, color: colors.slateInk, textAlign: 'left' },
  helpTitle: { marginTop: 8, marginLeft: 13, marginBottom: 8 },
  footer: { marginTop: 26, marginBottom: 8, marginHorizontal: 45, fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.textInverse, textAlign: 'center' },
});
