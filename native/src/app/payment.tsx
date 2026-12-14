// "Choose Your Payment Method" — Figma 187:2481: the indigo page, white back + wordmark, the
// two-line title and two white rows (Card Payment, Mobile Payment) with an indigo chevron.
// Reached from a paid plan's button on /plans. UI only: no payment provider is connected
// (Paymob needs its keys and Adam's yes), so a row says so plainly and nothing is charged.
import { Feather } from '@react-native-vector-icons/feather';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '@/lib/i18n';
import { safeBack } from '@/lib/nav';
import { fontFor } from '@/theme/tokens';

const METHODS = ['card', 'mobile'] as const;

export default function PaymentMethod() {
  const [picked, setPicked] = useState<(typeof METHODS)[number] | null>(null);
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.top}>
        <Pressable onPress={safeBack} style={styles.back} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.back')}>
          <Feather name="arrow-left" size={16} color="#0f172a" />
        </Pressable>
        <Image source={require('@/assets/brand/wordmark-white.png')} style={styles.wordmark} resizeMode="contain" accessibilityLabel="Salem" />
      </View>
      <Text style={styles.title} accessibilityRole="header">{t('pay.title')}</Text>
      <View style={styles.rows}>
        {METHODS.map((m) => (
          <Pressable key={m} onPress={() => setPicked(m)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.9 }]} accessibilityRole="button">
            <Text style={styles.rowText}>{t(`pay.${m}`)}</Text>
            <Feather name="chevron-right" size={22} color="#261cc1" />
          </Pressable>
        ))}
      </View>
      {picked ? <Text style={styles.notice} accessibilityLiveRegion="polite">{t('pay.notYet')}</Text> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#261cc1' },
  // Back 40 at (21, 108); wordmark at (100, 95) 182 × 66 (status bar 32 in the frame).
  top: { height: 92, marginTop: 48 },
  back: { position: 'absolute', left: 21, top: 13, width: 40, height: 40, borderRadius: 20, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  wordmark: { position: 'absolute', left: 100, top: 0, width: 182, height: 66 },
  // Title 28 bold white, two lines centred, 18 under the wordmark.
  title: { marginTop: 0, marginHorizontal: 40, fontFamily: fontFor(700), fontSize: 28, lineHeight: 36, color: '#ffffff', textAlign: 'center' },
  // Rows white r10 w359 h68 at x21, 33 apart; label 15 black at x45; chevron #261cc1 at x345.
  rows: { marginTop: 43, gap: 33, alignItems: 'center' },
  row: { width: 359, height: 68, borderRadius: 10, backgroundColor: '#ffffff', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingStart: 24, paddingEnd: 22 },
  rowText: { fontFamily: fontFor(400), fontSize: 15, color: '#000000' },
  notice: { marginTop: 24, marginHorizontal: 32, fontFamily: fontFor(500), fontSize: 15, lineHeight: 22, color: '#ffffff', textAlign: 'center' },
});
