// Role selection — laid out to the "Salem UI UX" Figma "Choose your experience"
// frame: indigo field, wordmark, tagline, and white role cards with a blue
// circular icon, title, description and chevron.
//
// Persists the chosen role to profiles.role and refreshes the auth store so the
// gate routes the user to the right dashboard.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from '@/navigation/router';
import { Feather } from '@react-native-vector-icons/feather';
import { supabase } from '@/lib/supabase';
import { useAuthStore, type AppRole } from '@/stores/authStore';
import { confirm } from '@/lib/confirm';
import { colors, fontFor, space } from '@/theme/tokens';
import { UserRoundIcon } from '@/components/icons';
import { t } from '@/lib/i18n';

type Choice = {
  value: AppRole;
  label: string;
  description?: string;
  titleColor: string;
};

// Matches the Figma card order and title colours (parent/doctor indigo,
// caregiver accent blue).
const CHOICES: Choice[] = [
  {
    value: 'elder',
    label: 'I am a parent',
    description: 'Simple buttons, big text, voice companion',
    titleColor: colors.primary,
  },
  {
    value: 'family',
    label: 'I am a Caregiver',
    description: 'Real-time health stats, alerts & summaries',
    titleColor: colors.accent,
  },
  { value: 'doctor', label: 'I am a Doctor', titleColor: colors.primary },
];

export default function RoleSelect() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);
  const refreshRole = useAuthStore((s) => s.refreshRole);
  const signOut = useAuthStore((s) => s.signOut);
  const roleChosen = useAuthStore((s) => s.roleChosen);
  const [busy, setBusy] = useState<AppRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Someone who already chose (their role read arrived late, or they chose just
  // now) goes back through the gate to their dashboard.
  useEffect(() => {
    if (roleChosen) router.replace('/');
  }, [roleChosen, router]);

  // No real "back" — onboarding is reached right after signup with no useful
  // history. The escape hatch is to sign out so the user can try a different
  // account.
  const onBack = () =>
    confirm({
      title: t('settings.signOutConfirmTitle'),
      confirmLabel: t('common.signOut'),
      cancelLabel: t('common.back'),
      destructive: true,
      onConfirm: signOut,
    });

  // The Figma cards are the action themselves — tapping one commits the role,
  // so there is no separate Continue button.
  //
  // This choice is PERMANENT. A database trigger (step24_role_is_permanent)
  // rejects any later change; to use Salem differently the person signs out and
  // creates a new account.
  const choose = async (role: AppRole) => {
    if (!userId || busy) return;
    setBusy(role);
    setError(null);
    const { error: err } = await supabase
      .from('profiles')
      .update({ role, role_chosen_at: new Date().toISOString() })
      .eq('id', userId);
    if (err) {
      setError(err.message);
      setBusy(null);
      return;
    }
    await refreshRole();
    setBusy(null);
    // Chosen → the effect above moves on. Otherwise the gate offers "Try again".
    if (!useAuthStore.getState().roleChosen) router.replace('/');
  };

  // The frame's language row. The app ships in English for now (LOCALE_PINNED in i18n),
  // so English is the selected one and Arabic says it is on the way, never a dead switch.
  const [langNote, setLangNote] = useState(false);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Not in the frame, kept: onboarding has no "back", so this signs out. */}
        <Pressable onPress={onBack} hitSlop={12} style={styles.back} accessibilityRole="button" accessibilityLabel={t('common.signOut')}>
          <Feather name="log-out" size={20} color={colors.onPrimaryMuted} />
        </Pressable>

        {/* Figma 187:1864, from the top of the screen: wordmark 229 × 83 at (81, 81),
            tagline at 159, section label at 241, cards from 303 (x 16, 359 wide, 20 apart),
            question at 675, language row at 724. */}
        <Image
          source={require('@/assets/brand/wordmark-white.png')}
          style={styles.wordmark}
          resizeMode="contain"
          accessibilityLabel="Salem"
        />
        <Text style={styles.tagline}>"Their Companion, Your Peace of Mind"</Text>
        <Text style={styles.sectionLabel}>CHOOSE YOUR EXPERIENCE</Text>

        <View style={styles.list}>
          {CHOICES.map((c) => (
            <Pressable
              key={c.value}
              onPress={() => choose(c.value)}
              disabled={!!busy}
              style={({ pressed }) => [styles.card, c.value === 'elder' ? styles.cardTop : null, pressed && { opacity: 0.92 }]}
              accessibilityRole="button"
              accessibilityLabel={c.description ? `${c.label}. ${c.description}` : c.label}
            >
              <View style={styles.iconCircle}>
                <UserRoundIcon size={32} />
              </View>
              <View style={styles.cardText}>
                <Text style={[styles.cardTitle, { color: c.titleColor }]}>{c.label}</Text>
                {c.description ? (
                  <Text style={styles.cardDesc}>{c.description}</Text>
                ) : null}
              </View>
              {busy === c.value ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Feather name="chevron-right" size={20} color={c.titleColor} />
              )}
            </Pressable>
          ))}
        </View>

        <Text maxScale={1.15} style={styles.question}>How would you like to use Salem?</Text>
        <View style={styles.langRow}>
          <View style={[styles.lang, styles.langOn]} accessibilityRole="radio" accessibilityState={{ selected: true }} aria-checked>
            <Text style={styles.langOnText}>English ✓</Text>
          </View>
          <Pressable onPress={() => setLangNote(true)} style={styles.lang} accessibilityRole="radio"
            accessibilityState={{ selected: false }} aria-checked={false} accessibilityLabel="العربية">
            <Text style={styles.langText}>العربية</Text>
          </Pressable>
        </View>
        {langNote ? <Text style={styles.langNote} accessibilityLiveRegion="polite">{t('role.arabicSoon')}</Text> : null}

        <Text style={styles.permanentNote}>
          You can only choose once. To use Salem in a different role later,
          sign out and create a new account.
        </Text>

        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  // The safe area gives the first 47; everything below is placed to the frame.
  scroll: { paddingBottom: space.xl },
  back: { position: 'absolute', left: 16, top: 4, padding: space.s, zIndex: 1 },
  wordmark: { width: 229, height: 83, marginTop: 34, alignSelf: 'center', marginRight: 2 },
  tagline: {
    width: 280, alignSelf: 'center', marginTop: -5,
    fontFamily: fontFor(500), fontSize: 16, lineHeight: 19, color: colors.onPrimaryMuted, textAlign: 'center',
  },
  sectionLabel: {
    marginTop: 44, marginLeft: 27, marginRight: 7,
    fontFamily: fontFor(600), fontSize: 15, lineHeight: 18, color: colors.onPrimaryMuted, textAlign: 'center',
  },
  list: { marginTop: 44, marginLeft: 16, marginRight: 18, gap: 20 },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 16,
    backgroundColor: colors.surface, borderRadius: 8, padding: 24,
  },
  cardTop: { alignItems: 'flex-start' },
  iconCircle: {
    width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  cardText: { flex: 1, minWidth: 0, gap: 4 },
  cardTitle: { fontFamily: fontFor(700), fontSize: 18, lineHeight: 22 },
  cardDesc: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 16, color: '#666666' },
  question: {
    marginTop: 16, marginLeft: -19, marginRight: 30,
    fontFamily: fontFor(700), fontSize: 20, lineHeight: 33, color: colors.textInverse, textAlign: 'right',
  },
  langRow: { flexDirection: 'row', gap: 12, marginTop: 16, marginLeft: 17, marginRight: 18 },
  lang: {
    flex: 1, minHeight: 52, borderRadius: 16, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  langOn: { backgroundColor: '#eeedfc', borderWidth: 2, borderColor: colors.primary },
  langText: { fontFamily: fontFor(400), fontSize: 16, lineHeight: 26, color: '#20243c' },
  langOnText: { fontFamily: fontFor(700), fontSize: 17, lineHeight: 28, color: colors.primary },
  langNote: {
    marginTop: 8, marginHorizontal: 17, fontFamily: fontFor(400), fontSize: 14, lineHeight: 20,
    color: colors.onPrimaryMuted, textAlign: 'center',
  },
  permanentNote: {
    marginTop: space.l, marginHorizontal: 24,
    fontFamily: fontFor(400), fontSize: 13, lineHeight: 18, color: colors.onPrimaryMuted, textAlign: 'center',
  },
  error: { fontFamily: fontFor(400), fontSize: 15, lineHeight: 22, color: colors.textInverse, textAlign: 'center', marginTop: space.m, marginHorizontal: 24 },
});
