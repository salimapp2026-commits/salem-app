// "Choose Your Payment Method" — Figma 187:2481: the indigo page, white back + wordmark, the
// two-line title and two white rows (Card Payment, Mobile Payment) with an indigo chevron.
// Reached from a paid plan's button on /plans. UI only: no payment provider is connected
// (Paymob needs its keys and Adam's yes), so a row says so plainly and nothing is charged.
//
// ?doctor=<id>&name&price, from the doctor directory, or ?doctor=code from "add a doctor"
// (Adam, 14 Dec 2026): the doctor's subscription. It comes before the doctor joins; until a
// provider is connected the person continues as a test. Then subscribe_to_doctor (step38a):
// 'added' = a demo doctor joined at once, 'code' = a real doctor joins with the one-time code.
// The caregiver pays, never the elder: an elder who lands here is told so (step38b).
import { Feather } from '@react-native-vector-icons/feather';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t, tf } from '@/lib/i18n';
import { safeBack } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { useLocalSearchParams, useRouter } from '@/navigation/router';
import { useAuthStore } from '@/stores/authStore';
import { fontFor } from '@/theme/tokens';

const METHODS = ['card', 'mobile'] as const;

export default function PaymentMethod() {
  const elder = useAuthStore((s) => s.role) === 'elder';
  const [picked, setPicked] = useState<(typeof METHODS)[number] | null>(null);
  const router = useRouter();
  const qc = useQueryClient();
  const { doctor, name, price, elderId } = useLocalSearchParams<{ doctor?: string; name?: string; price?: string; elderId?: string }>();
  const [state, setState] = useState<'idle' | 'busy' | 'added' | 'failed'>('idle');
  const toCode = () => router.replace({ pathname: '/link/add', params: { doctor: '1', ...(elderId ? { elderId } : {}) } });
  const goOn = async () => {
    if (doctor === 'code') { toCode(); return; }
    setState('busy');
    const { data, error } = await supabase.rpc('subscribe_to_doctor', { p_doctor_id: doctor, p_elder_id: elderId ?? null });
    if (error) { setState('failed'); return; }
    if (data !== 'added') { toCode(); return; }
    setState('added');
    void qc.invalidateQueries();
  };
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
      <View style={styles.top}>
        <Pressable onPress={safeBack} style={styles.back} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.back')}>
          <Feather name="arrow-left" size={16} color="#0f172a" />
        </Pressable>
        <Image source={require('@/assets/brand/wordmark-white.png')} style={styles.wordmark} resizeMode="contain" accessibilityLabel="Salem" />
      </View>
      {doctor ? (
        <View style={styles.doctor}>
          <Text style={styles.doctorTitle}>{name || t('pay.doctorTitle')}</Text>
          {price ? <Text style={styles.doctorPrice}>{tf('dd.perMonth', { n: price })}</Text> : null}
          <Text style={styles.doctorText}>{t(price ? 'dd.subscribeNote' : 'pay.doctorAny')}</Text>
        </View>
      ) : null}
      {elder ? <Text style={styles.notice}>{t('pay.caregiverOnly')}</Text> : state === 'added' ? (
        <View accessibilityLiveRegion="polite">
          <Text style={[styles.title, styles.after]}>{tf('pay.added', { name: name ?? t('co.doctor') })}</Text>
          <Text style={styles.notice}>{t('pay.addedSub')}</Text>
          <Pressable onPress={safeBack} style={({ pressed }) => [styles.go, pressed && { opacity: 0.9 }]} accessibilityRole="button"><Text style={styles.goText}>{t('link.done')}</Text></Pressable>
        </View>
      ) : <>
      <Text style={[styles.title, doctor ? styles.after : null]} accessibilityRole="header">{t('pay.title')}</Text>
      <View style={styles.rows}>
        {METHODS.map((m) => (
          <Pressable key={m} onPress={() => setPicked(m)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.9 }]} accessibilityRole="button">
            <Text style={styles.rowText}>{t(`pay.${m}`)}</Text>
            <Feather name="chevron-right" size={22} color="#261cc1" />
          </Pressable>
        ))}
      </View>
      {picked ? <Text style={styles.notice} accessibilityLiveRegion="polite">{t(state === 'failed' ? 'pay.failed' : doctor ? 'pay.test' : 'pay.notYet')}</Text> : null}
      {picked && doctor ? (
        <Pressable onPress={() => void goOn()} disabled={state === 'busy'} style={({ pressed }) => [styles.go, (pressed || state === 'busy') && { opacity: 0.85 }]} accessibilityRole="button">
          <Text style={styles.goText}>{t('pay.continue')}</Text>
        </Pressable>
      ) : null}
      </>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#261cc1' },
  scroll: { paddingBottom: 24 },
  // The doctor's subscription (not in the frame): white card over the two payment rows.
  doctor: { marginHorizontal: 17, marginTop: 8, backgroundColor: '#ffffff', borderRadius: 16, padding: 20, gap: 6 },
  doctorTitle: { fontFamily: fontFor(700), fontSize: 20, lineHeight: 28, color: '#261cc1', textAlign: 'left' },
  doctorPrice: { fontFamily: fontFor(700), fontSize: 24, lineHeight: 32, color: '#151934', textAlign: 'left' },
  doctorText: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 21, color: '#4c5671', textAlign: 'left' },
  after: { marginTop: 28 },
  go: { marginTop: 20, marginHorizontal: 17, minHeight: 60, borderRadius: 16, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10 },
  goText: { fontFamily: fontFor(600), fontSize: 17, color: '#261cc1', textAlign: 'center' },
  // Back 40 at (21, 108); wordmark at (100, 95) 182 × 66 (status bar 32 in the frame).
  top: { height: 92, marginTop: 48 },
  back: { position: 'absolute', left: 21, top: 13, width: 40, height: 40, borderRadius: 20, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  wordmark: { position: 'absolute', left: '50%', marginLeft: -96.5, top: 0, width: 182, height: 66 },
  // Title 28 bold white, two lines centred, 18 under the wordmark.
  title: { marginTop: 0, marginHorizontal: 40, fontFamily: fontFor(700), fontSize: 28, lineHeight: 36, color: '#ffffff', textAlign: 'center' },
  // Rows white r10 w359 h68 at x21, 33 apart; label 15 black at x45; chevron #261cc1 at x345.
  rows: { marginTop: 43, gap: 33, alignItems: 'center' },
  row: { alignSelf: 'stretch', marginHorizontal: 17, height: 68, borderRadius: 10, backgroundColor: '#ffffff', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingStart: 24, paddingEnd: 22 },
  rowText: { fontFamily: fontFor(400), fontSize: 15, color: '#000000' },
  notice: { marginTop: 24, marginHorizontal: 32, fontFamily: fontFor(500), fontSize: 15, lineHeight: 22, color: '#ffffff', textAlign: 'center' },
});
