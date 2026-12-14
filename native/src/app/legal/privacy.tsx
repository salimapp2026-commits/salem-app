// Privacy Policy — English first (the shipping UI language), Arabic below. The text
// lives in src/lib/privacyPolicy.ts (RELEASE RULE there: only what ships).
//
// Opened three ways: from Settings and from the sign-up screen (read only), and by the
// auth gate with ?agree=1 for an account that hasn't agreed to this version yet — then
// it ends with "I agree" (and a way out: sign out).
//
// Placeholders to replace before public launch: the company's legal name and a real
// contact address (CONTACT below). Have the text reviewed by counsel before launch.
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SosButton } from '@/components/SosButton';
import { getLocale } from '@/lib/i18n';
import { useAuthStore } from '@/stores/authStore';
import { FieldScreen, SubHeader } from '@/components/dashboard';
import { useLocalSearchParams, useRouter } from '@/navigation/router';
import { acceptPrivacy } from '@/lib/privacyConsent';
import { POLICY, PRIVACY_UPDATED } from '@/lib/privacyPolicy';
import { supabase } from '@/lib/supabase';
import { colors, fonts, radius, space, type } from '@/theme/tokens';

const CONTACT = 'privacy@salem.app'; // TODO: replace with the real contact before launch

export default function PrivacyPolicy() {
  const router = useRouter();
  const { agree } = useLocalSearchParams<{ agree?: string }>();
  const asking = agree === '1';
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);

  const isElder = useAuthStore((s) => s.role) === 'elder';
  const arFirst = getLocale() === 'ar';
  // Signing out from here is never one tap: an elder would need the password to get back.
  const signOut = () => Alert.alert('Sign out? · تخرج من الحساب؟', 'You will need to sign in again. · هتحتاج تدخل تاني.', [
    { text: 'Stay · خليك', style: 'cancel' },
    { text: 'Sign out · خروج', style: 'destructive', onPress: () => void supabase.auth.signOut().finally(() => router.replace('/')) },
  ]);

  const onAgree = async () => {
    setBusy(true);
    setErr(false);
    try {
      await acceptPrivacy();
      router.replace('/');
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FieldScreen>
      <SubHeader title={arFirst ? 'سياسة الخصوصية' : 'Privacy Policy'} right={asking && isElder ? <SosButton variant="pill" /> : undefined} />
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.card}>
          {asking ? (
            <Text style={styles.ask}>
              Please read Salem's privacy policy and press "I agree" to continue.{'\n'}
              <Text style={styles.rtl}>من فضلك اقرا سياسة الخصوصية ودوس «موافق» عشان تكمل.</Text>
            </Text>
          ) : null}
          {arFirst ? <Arabic /> : <English />}
          <View style={styles.divider} />
          {arFirst ? <English /> : <Arabic />}
        </View>

      </ScrollView>
        {asking ? (
          <View style={styles.agreeBox}>
            {err ? <Text style={styles.err}>Couldn't save. Please try again. · محصلش حفظ. جرّب تاني.</Text> : null}
            <Pressable onPress={onAgree} disabled={busy} style={({ pressed }) => [styles.agree, (pressed || busy) && { opacity: 0.85 }]} accessibilityRole="button">
              {busy ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.agreeText}>I agree · موافق</Text>}
            </Pressable>
            <Pressable onPress={signOut} hitSlop={8} accessibilityRole="button">
              <Text style={styles.out}>Sign out · خروج</Text>
            </Pressable>
          </View>
        ) : null}
    </FieldScreen>
  );
}

function English() {
  return (
    <>
      <Text style={styles.altTitle}>Privacy Policy (English)</Text>
      <Text style={styles.updated}>Last updated: {PRIVACY_UPDATED.en}</Text>
      {POLICY.map((s) => <Section key={s.en.h} h={s.en.h} p={s.en.p} />)}
      <Section h="Contact" p={[`For any privacy question, contact us at: ${CONTACT}`]} />
    </>
  );
}

function Arabic() {
  return (
    <>
      <Text style={[styles.altTitle, styles.rtl]}>سياسة الخصوصية (العربية)</Text>
      <Text style={[styles.updated, styles.rtl]}>آخر تحديث: {PRIVACY_UPDATED.ar}</Text>
      {POLICY.map((s) => <Section key={s.ar.h} h={s.ar.h} p={s.ar.p} rtl />)}
      <Section h="التواصل" p={[`لأي سؤال عن الخصوصية، كلّمنا على: ${CONTACT}`]} rtl />
    </>
  );
}

function Section({ h, p, rtl }: { h: string; p: string[]; rtl?: boolean }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.h, rtl && styles.rtl]}>{h}</Text>
      {p.map((line) => <Text key={line.slice(0, 40)} style={[styles.p, rtl && styles.rtl]}>{line}</Text>)}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.m, paddingBottom: space.xxl, gap: space.l },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: space.l, gap: space.l },
  ask: { ...type.bodyLarge, color: colors.primary, textAlign: 'left' },
  updated: { ...type.caption, color: colors.textSecondary, textAlign: 'left' },
  section: { gap: space.s },
  h: { ...type.subtitle, color: colors.textPrimary, textAlign: 'left' },
  p: { ...type.body, color: colors.textPrimary, textAlign: 'left', lineHeight: 26 },
  // The Arabic half keeps its own direction while the app ships LTR.
  rtl: { textAlign: 'right', writingDirection: 'rtl', fontFamily: fonts.arabicBody },
  divider: { height: 1, backgroundColor: colors.divider },
  altTitle: { ...type.subtitle, color: colors.textSecondary, textAlign: 'left' },
  agreeBox: { gap: space.s, alignItems: 'center', paddingHorizontal: space.m, paddingTop: space.s, paddingBottom: space.l, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.divider },
  agree: { alignSelf: 'stretch', minHeight: 56, borderRadius: radius.button, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  agreeText: { ...type.subtitle, color: colors.textInverse },
  out: { ...type.body, color: colors.textSecondary, textDecorationLine: 'underline' },
  err: { ...type.body, color: colors.alertCritical, textAlign: 'center' },
});
