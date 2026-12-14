// Doctor directory — Figma "Doctor directory" (187:2016): the indigo page, wordmark · SOS (elder)
// · bell, the grey search field, Favorites / History / Following, and white doctor cards (blue
// 104 × 97 icon tile, name in indigo, specialty and clinic address in grey). Data: the
// doctor_directory function (step36b) — only doctors who chose to be listed, only name,
// specialty and clinic. Tapping a card opens the doctor: keep as favourite, and invite them to
// the care circle with a one-time code (the existing /link/add flow — listing never gives a
// doctor access by itself). Until step36b is on the server the page says the directory opens soon.
import { Feather } from '@react-native-vector-icons/feather';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BellIcon } from '@/components/icons';
import { RoleTabBar } from '@/components/dashboard';
import { SosButton } from '@/components/SosButton';
import { type DirectoryDoctor, directoryMissing, loadFavorites, type Pill, pickDoctors, saveFavorites } from '@/lib/doctorDirectory';
import { t, tf } from '@/lib/i18n';
import { openConversationWith } from '@/lib/messages';
import { supabase } from '@/lib/supabase';
import { useRouter } from '@/navigation/router';
import { useAuthStore } from '@/stores/authStore';
import { fontFor } from '@/theme/tokens';

const PILLS: { key: Pill; icon: React.ComponentProps<typeof Feather>['name'] }[] = [
  { key: 'favorites', icon: 'heart' },
  { key: 'history', icon: 'clock' },
  { key: 'following', icon: 'user-check' },
];
// The frame's three cards: white, then two very light warm whites.
const CARD_BG = ['#ffffff', '#fff8f8', '#fffcfc'];

export default function DoctorDirectory() {
  const router = useRouter();
  const role = useAuthStore((s) => s.role);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [pill, setPill] = useState<Pill | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [open, setOpen] = useState<DirectoryDoctor | null>(null);

  useEffect(() => { void loadFavorites().then(setFavorites); }, []);
  // Search 300 ms after the last letter.
  useEffect(() => {
    const id = setTimeout(() => setQuery(text.trim()), 300);
    return () => clearTimeout(id);
  }, [text]);

  const list = useQuery({
    queryKey: ['doctor_directory', query],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('doctor_directory', { p_query: query || null });
      if (error) throw error;
      return (data ?? []) as DirectoryDoctor[];
    },
    retry: (n, e) => !directoryMissing(e as { code?: string }) && n < 2,
  });
  const favSet = useMemo(() => new Set(favorites), [favorites]);
  const shown = pickDoctors(list.data ?? [], pill, favSet);
  // Only the primary caretaker pays and adds a doctor, never the elder (Adam, 14 Dec 2026).
  const me = useAuthStore((s) => s.user?.id);
  const primary = useQuery({
    queryKey: ['is_primary_caretaker', me],
    enabled: !!me && role !== 'elder' && role !== 'doctor',
    queryFn: async () => {
      const { data, error } = await supabase.from('care_circle_members').select('id')
        .eq('user_id', me!).eq('status', 'active').eq('member_role', 'primary_caretaker').eq('can_manage_circle', true);
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });
  const canAdd = primary.data === true;
  const missing = list.isError && directoryMissing(list.error as { code?: string });

  // A doctor in the circle: the usual 1:1 conversation (same as Care Circle's "Message Dr.").
  const [busy, setBusy] = useState(false);
  const message = async (id: string) => {
    setBusy(true);
    try {
      const conv = await openConversationWith(id);
      setOpen(null);
      router.push({ pathname: '/messages/[id]', params: { id: conv } });
    } catch {
      setOpen(null);
      router.push('/messages');
    } finally {
      setBusy(false);
    }
  };

  const toggleFav = (id: string) => {
    const next = favSet.has(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
    setFavorites(next);
    void saveFavorites(next);
  };

  const empty = missing ? t('dd.soon')
    : list.isError ? t('dd.error')
    : list.isLoading ? t('common.loading')
    : shown.length ? null
    : pill ? t(`dd.empty.${pill}`)
    : query ? t('dd.noMatch')
    : t('dd.none');

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.top}>
        <Image source={require('@/assets/brand/wordmark-white.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="Salem" />
        <View style={styles.topRight}>
          {role === 'elder' ? <SosButton variant="pill" /> : null}
          <Pressable onPress={() => router.push('/notifications')} hitSlop={10} style={styles.bell} accessibilityRole="button" accessibilityLabel={t('more.notifications')}>
            <BellIcon size={26} color="#ffffff" />
          </Pressable>
        </View>
      </View>

      <View style={styles.search}>
        <Feather name="search" size={24} color="#828282" />
        <TextInput value={text} onChangeText={setText} placeholder={t('dd.search')} placeholderTextColor="#828282"
          style={styles.searchInput} returnKeyType="search" autoCorrect={false} accessibilityLabel={t('dd.search')} />
      </View>

      <View style={styles.pills}>
        {PILLS.map((p) => {
          const on = pill === p.key;
          return (
            <Pressable key={p.key} onPress={() => setPill(on ? null : p.key)} style={[styles.pill, on && styles.pillOn]}
              accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Feather name={p.icon} size={18} color={on ? '#261cc1' : '#ffffff'} />
              <Text style={[styles.pillText, on && { color: '#261cc1' }]}>{t(`dd.pill.${p.key}`)}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView style={styles.flex} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {empty ? <Text style={styles.empty}>{empty}</Text> : shown.map((d, i) => (
          <Pressable key={d.id} onPress={() => setOpen(d)} style={({ pressed }) => [styles.card, { backgroundColor: CARD_BG[i % 3] }, pressed && { opacity: 0.9 }]}
            accessibilityRole="button" accessibilityLabel={[d.name, d.specialty, d.clinic_address].filter(Boolean).join(', ')}>
            <View style={styles.tile}><Feather name="user" size={32} color="#ffffff" /></View>
            <View style={styles.cardText}>
              <Text style={styles.name} numberOfLines={2}>{d.name?.trim() || t('co.doctor')}</Text>
              {d.specialty ? <Text style={styles.meta}>{d.specialty}</Text> : null}
              {d.clinic_address ? <Text style={styles.meta} numberOfLines={2}>{d.clinic_address}</Text> : null}
              {d.price_egp ? <Text style={styles.price}>{tf('dd.perMonth', { n: d.price_egp })}</Text> : null}
            </View>
            {favSet.has(d.id) ? <Feather name="heart" size={16} color="#ef4444" style={styles.favMark} /> : null}
          </Pressable>
        ))}
      </ScrollView>

      <RoleTabBar active="home" />

      <Modal visible={!!open} transparent animationType="slide" onRequestClose={() => setOpen(null)}>
        <Pressable style={styles.scrim} onPress={() => setOpen(null)} accessibilityRole="button" accessibilityLabel={t('ps.close')} />
        {open ? (
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <View style={styles.tileSmall}><Feather name="user" size={26} color="#ffffff" /></View>
              <View style={styles.cardText}>
                <Text style={styles.name}>{open.name?.trim() || t('co.doctor')}</Text>
                {open.specialty ? <Text style={styles.meta}>{open.specialty}</Text> : null}
                {open.qualifications ? <Text style={styles.meta}>{open.qualifications}</Text> : null}
                {open.clinic_address ? <Text style={styles.meta}>{open.clinic_address}</Text> : null}
                {open.price_egp ? <Text style={styles.price}>{tf('dd.perMonth', { n: open.price_egp })}</Text> : null}
              </View>
            </View>
            {open.in_my_circle ? <Text style={styles.inCircle}>{t('dd.inCircle')}</Text> : null}
            {open.in_my_circle ? (
              <Pressable onPress={() => void message(open.id)} disabled={busy} style={[styles.btn, styles.btnNavy, busy && { opacity: 0.6 }]} accessibilityRole="button">
                <Feather name="message-circle" size={20} color="#ffffff" />
                <Text style={[styles.btnText, { color: '#ffffff' }]}>{t('dd.message')}</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => toggleFav(open.id)} style={[styles.btn, styles.btnLight]} accessibilityRole="button">
              <Feather name="heart" size={20} color={favSet.has(open.id) ? '#ef4444' : '#1a237e'} />
              <Text style={[styles.btnText, { color: '#1a237e' }]}>{t(favSet.has(open.id) ? 'dd.unfav' : 'dd.fav')}</Text>
            </Pressable>
            {role !== 'doctor' && !open.in_my_circle ? (
              <>
                {/* Every doctor joins through a subscription (Adam, 14 Dec 2026): the payment page first. */}
                {open.price_egp && canAdd ? (
                  <Pressable onPress={() => { const d = open; setOpen(null); router.push({ pathname: '/payment', params: { doctor: d.id, name: d.name?.trim() || t('co.doctor'), price: String(d.price_egp) } }); }}
                    style={[styles.btn, styles.btnNavy]} accessibilityRole="button">
                    <Feather name="user-plus" size={20} color="#ffffff" />
                    <Text style={[styles.btnText, { color: '#ffffff' }]}>{t('dd.subscribe')}</Text>
                  </Pressable>
                ) : null}
                <Text style={styles.note}>{t(!open.price_egp ? 'dd.noPrice' : canAdd ? 'dd.subscribeNote' : role === 'elder' ? 'dd.askCaregiver' : 'dd.onlyPrimary')}</Text>
              </>
            ) : null}
            <Pressable onPress={() => setOpen(null)} style={styles.closeBtn} accessibilityRole="button">
              <Text style={styles.closeText}>{t('ps.close')}</Text>
            </Pressable>
          </View>
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#261cc1' },
  flex: { flex: 1 },
  // Frame (status bar 32): wordmark 157 × 56 at (4, 31); SOS at (254, 43); bell at the right edge.
  top: { height: 54, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  logo: { width: 157, height: 56, marginStart: 4 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 14, marginEnd: 14 },
  bell: { padding: 2 },
  // Search #f5f5f5 r8 pl12 pr16 gap12 w364 at (17, 86); 36 high here (frame 29) for typing.
  search: { marginStart: 17, marginEnd: 12, minHeight: 36, borderRadius: 8, backgroundColor: '#f5f5f5', flexDirection: 'row', alignItems: 'center', gap: 12, paddingStart: 12, paddingEnd: 16 },
  searchInput: { flex: 1, fontFamily: fontFor(400), fontSize: 16, color: '#151934', paddingVertical: 4, textAlign: 'left' },
  // Pills gap8 at (42, 122): 1 px #e6e6e6, r6, px10 py5, icon 18 + 14/500 white.
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginStart: 42, marginTop: 0 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: '#e6e6e6', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5, minHeight: 34 },
  pillOn: { backgroundColor: '#ffffff' },
  pillText: { fontFamily: fontFor(500), fontSize: 14, lineHeight: 22, color: '#ffffff' },
  // Cards r8 w326 h206 at x36, 20 apart, first at y161.
  list: { paddingTop: 5, paddingBottom: 24, gap: 20 },
  card: { marginStart: 36, marginEnd: 31, minHeight: 206, borderRadius: 8, flexDirection: 'row', alignItems: 'center', paddingStart: 17, paddingEnd: 12, gap: 12 },
  tile: { width: 104, height: 97, borderRadius: 28, backgroundColor: '#3a9aff', alignItems: 'center', justifyContent: 'center' },
  cardText: { flex: 1, gap: 4 },
  name: { fontFamily: fontFor(700), fontSize: 18, color: '#261cc1', textAlign: 'left' },
  price: { fontFamily: fontFor(700), fontSize: 14, color: '#151934', textAlign: 'left' },
  meta: { fontFamily: fontFor(400), fontSize: 13, color: '#666666', textAlign: 'left' },
  favMark: { position: 'absolute', top: 12, end: 12 },
  empty: { marginTop: 40, marginHorizontal: 32, fontFamily: fontFor(500), fontSize: 16, lineHeight: 24, color: '#ffffff', textAlign: 'center' },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { backgroundColor: '#ffffff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, gap: 14 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  tileSmall: { width: 64, height: 60, borderRadius: 18, backgroundColor: '#3a9aff', alignItems: 'center', justifyContent: 'center' },
  inCircle: { alignSelf: 'flex-start', backgroundColor: '#eaf5f0', color: '#176b56', fontFamily: fontFor(600), fontSize: 13, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 100, overflow: 'hidden' },
  btn: { minHeight: 56, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 18 },
  btnLight: { backgroundColor: '#e8eaf6' },
  btnNavy: { backgroundColor: '#1a237e' },
  btnText: { fontFamily: fontFor(600), fontSize: 17 },
  note: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 20, color: '#4c5671', textAlign: 'left' },
  closeBtn: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 20 },
  closeText: { fontFamily: fontFor(600), fontSize: 16, color: '#261cc1' },
});
