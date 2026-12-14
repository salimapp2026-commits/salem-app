// "Language and accessibility" — Figma 199:694 (14 Dec 2026), from Profile settings.
// Every control does something: text size and high contrast change the app's text
// (components/Text), Read messages aloud shows or hides the speaker on Rafiq's messages,
// the voice speed changes how fast the phone reads them. "Speak button labels" is the
// phone's own screen reader: the switch shows its real state and opens its settings.
// Nothing is saved until "Save preferences".
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Alert, AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@react-native-vector-icons/feather';
import { useRouter } from '@/navigation/router';
import { RoleTabBar } from '@/components/dashboard';
import { FrameHeader } from '@/components/FrameHeader';
import { ContrastIcon, SpeechBarsIcon } from '@/components/icons';
import { BigButton, DetailRow } from '@/components/profileParts';
import { Toggle } from '@/components/Toggle';
import { A11Y_DEFAULTS, TEXT_SIZES, type A11yPrefs, type VoiceSpeed } from '@/lib/a11yPrefs';
import { SHOW_VOICE_SPEED } from '@/lib/hiddenUi';
import { getLocale, t, tf } from '@/lib/i18n';
import { speak, speechAvailable, stopSpeaking } from '@/lib/speech';
import { useSelfProfile } from '@/lib/useSelfProfile';
import { loadA11y, saveA11y, useA11y } from '@/stores/a11yStore';
import { useAuthStore } from '@/stores/authStore';
import { colors, fontFor, radius } from '@/theme/tokens';

/** TalkBack / VoiceOver: on or off right now. */
function useScreenReader() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => void AccessibilityInfo.isScreenReaderEnabled().then(setOn).catch(() => {});
    read();
    const a = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    const b = AppState.addEventListener('change', (s) => { if (s === 'active') read(); });
    return () => { a?.remove(); b.remove(); };
  }, []);
  return on;
}

const openReaderSettings = () => {
  if (Platform.OS === 'android') void Linking.sendIntent('android.settings.ACCESSIBILITY_SETTINGS').catch(() => Linking.openSettings());
  else void Linking.openSettings();
};

export default function AccessibilityScreen() {
  const router = useRouter();
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const saved = useA11y((s) => s.prefs);
  const self = useSelfProfile();
  // Only what was touched here; everything else follows what is saved.
  const [draft, setDraft] = useState<Partial<A11yPrefs>>({});
  const [busy, setBusy] = useState(false);
  const reader = useScreenReader();
  useEffect(() => { void loadA11y(me); }, [me]);
  useEffect(() => () => stopSpeaking(), []);

  const now = { ...saved, ...draft };
  const set = (p: Partial<A11yPrefs>) => setDraft((d) => ({ ...d, ...p }));
  const scale = now.text_scale;
  const first = (self.data?.display_name ?? '').trim().split(/\s+/)[0];

  const save = async () => {
    if (!me || busy) return;
    setBusy(true);
    const ok = await saveA11y(me, draft).catch(() => false);
    setBusy(false);
    if (ok) setDraft({});
    Alert.alert(t(ok ? 'settings.saved' : 'la.saveFailed'));
  };
  const restore = () => {
    const { voice_first: _kept, ...d } = A11Y_DEFAULTS;   // voice_first belongs to Settings
    setDraft(d);
  };
  const sample = async () => {
    const ok = await speak(t('la.sampleText'), getLocale() === 'ar' ? 'ar' : 'en', now.voice_speed);
    if (!ok) Alert.alert(t('rc.noTts'));
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <FrameHeader size="profile" onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        <Text style={styles.title} accessibilityRole="header">{t('la.title')}</Text>

        <View style={styles.card}>
          <Text style={styles.h21}>{t('la.appLanguage')}</Text>
          <BigButton label={`${getLocale() === 'ar' ? 'العربية' : 'English'} ✓`} onPress={() => Alert.alert(t('la.appLanguage'), t('la.onlyEnglish'))} />
          <Text style={styles.small}>{t('la.languageNote')}</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.between}>
            <Text style={styles.h20}>{t('settings.textScale')}</Text>
            <View style={styles.sizeBadge}><Text style={styles.sizeBadgeText}>{tf(scale <= 1 ? 'la.badgeNormal' : scale >= 1.5 ? 'la.badgeXl' : 'la.badgeLarge', { n: Math.round(scale * 100) })}</Text></View>
          </View>
          <View style={styles.sizes}>
            {TEXT_SIZES.map((v) => {
              const on = scale === v;
              return (
                <Pressable key={v} onPress={() => set({ text_scale: v })} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on}
                  style={({ pressed }) => [styles.size, on && styles.sizeOn, pressed && styles.pressed]}>
                  <Text style={[styles.sizeText, on && { color: colors.surface }]}>{Math.round(v * 100)}%{on ? ' ✓' : ''}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.preview}>
            <Text scale={scale} style={styles.previewHi}>{first ? tf('la.previewHi', { name: first }) : t('la.previewHiNoName')}</Text>
            <Text scale={scale} style={[styles.previewBody, now.high_contrast && { color: '#000000' }]}>{t('la.previewBody')}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <DetailRow icon={<ContrastIcon size={22} />} title={t('settings.highContrast')} sub={t('la.contrastSub')}
            right={<Toggle label={t('settings.highContrast')} value={now.high_contrast} onChange={(v) => set({ high_contrast: v })} />} />
          <DetailRow icon={<Feather name="volume" size={20} color={colors.navyInk} />} title={t('la.readAloud')} sub={t('la.readAloudSub')}
            right={<Toggle label={t('la.readAloud')} value={now.read_aloud} onChange={(v) => set({ read_aloud: v })} />} />
          <DetailRow icon={<SpeechBarsIcon size={22} />} title={t('la.labels')} sub={t('la.labelsSub')}
            right={<Toggle label={t('la.labels')} value={reader} onChange={openReaderSettings} />} />
        </View>

        {SHOW_VOICE_SPEED ? <View style={styles.card}>
          <Text style={styles.h20}>{t('la.voiceSpeed')}</Text>
          <View style={styles.speeds}>
            {(['slow', 'normal', 'fast'] as VoiceSpeed[]).map((v) => {
              const on = now.voice_speed === v;
              return (
                <Pressable key={v} onPress={() => set({ voice_speed: v })} hitSlop={{ top: 10, bottom: 10, left: 5, right: 5 }} accessibilityRole="radio"
                  accessibilityState={{ checked: on }} aria-checked={on} style={[styles.speed, on && styles.speedOn]}>
                  <Text style={[styles.speedText, on && { color: colors.navyInk }]}>{t(`la.${v}`)}{on ? ' ✓' : ''}</Text>
                </Pressable>
              );
            })}
          </View>
          <BigButton label={t('la.sample')} onPress={() => void sample()} disabled={!speechAvailable} icon={<Feather name="play" size={24} color={colors.navyInk} />} />
        </View> : null}

        <View style={styles.wide}><BigButton kind="navy" label={t('la.save')} onPress={() => void save()} disabled={busy} /></View>
        <View style={styles.wide}><BigButton kind="white" label={t('la.restore')} onPress={restore} disabled={busy} /></View>
      </ScrollView>
      <RoleTabBar active="more" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  scroll: { paddingBottom: 24, gap: 18 },
  pressed: { opacity: 0.85 },
  // Title Inter 700 36/58 at (20, 149), two lines.
  title: { marginTop: 9, marginBottom: 11, marginHorizontal: 20, fontFamily: fontFor(700), fontSize: 36, lineHeight: 58, color: colors.textInverse, textAlign: 'left' },
  // Cards at x 17, w 342.
  card: { marginLeft: 17, marginRight: 34, backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 },
  wide: { marginLeft: 17, marginRight: 34 },
  h21: { fontFamily: fontFor(700), fontSize: 21, lineHeight: 35, color: colors.cardInk, textAlign: 'left' },
  h20: { flexShrink: 1, fontFamily: fontFor(700), fontSize: 20, lineHeight: 33, color: colors.cardInk, textAlign: 'left' },
  small: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.slateInk, textAlign: 'left' },
  between: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sizeBadge: { marginTop: -6, backgroundColor: colors.periwinkle, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 },
  sizeBadgeText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: colors.navyInk },
  sizes: { flexDirection: 'row', gap: 8 },
  size: { flex: 1, minHeight: 58, borderRadius: 16, backgroundColor: colors.cardBadge, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  sizeOn: { backgroundColor: colors.navyInk },
  sizeText: { fontFamily: fontFor(600), fontSize: 16, lineHeight: 26, color: colors.cardInk },
  preview: { backgroundColor: colors.cardBadge, borderRadius: 16, padding: 18, gap: 10 },
  previewHi: { fontFamily: fontFor(700), fontSize: 20, lineHeight: 33, color: colors.cardInk, textAlign: 'left' },
  previewBody: { fontFamily: fontFor(400), fontSize: 16, lineHeight: 26.4, color: colors.cardInk, textAlign: 'left' },
  speeds: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  speed: { backgroundColor: colors.cardBadge, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 },
  speedOn: { backgroundColor: colors.periwinkle },
  speedText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: colors.slateInk },
});
