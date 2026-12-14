// "Pair Parent Device" — Figma "Pairing · Scan" (187:1814): the indigo page, the wordmark,
// a dark round close button, "Scan your parent's code", the dashed blue target box with the
// camera inside, and "Or enter code manually".
//
// Camera scanning approved by the founder on 2026-12-11 (react-native-camera-kit, ML Kit on
// the phone; nothing is photographed, kept or sent). The camera reads only the Salem pairing
// QR the share screen shows (lib/linkCode parsePairQr). The first good read stops scanning
// and opens the code screen (/link/join) with the code filled in, where the person still
// sees who they are joining and confirms. The scanner itself never calls the server, so a
// wrong QR never uses one of the 5 tries. No camera (refused, or it fails to start) → the
// box says so, with Settings, and the manual code keeps working.
import { Feather } from '@react-native-vector-icons/feather';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Camera } from 'react-native-camera-kit';
import { KeyboardIcon } from '@/components/icons';
import { useRouter } from '@/navigation/router';
import { safeBack } from '@/lib/nav';
import { parsePairQr } from '@/lib/linkCode';
import { askCamera } from '@/lib/cameraPermission';
import { t } from '@/lib/i18n';
import { fontFor } from '@/theme/tokens';

type CameraState = 'asking' | 'on' | 'off';

export default function PairScan() {
  const router = useRouter();
  const [camera, setCamera] = useState<CameraState>('asking');
  const [notSalem, setNotSalem] = useState(false);
  const done = useRef(false);
  const hint = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    askCamera().then((ok) => { if (alive) setCamera(ok ? 'on' : 'off'); });
    return () => {
      alive = false;
      if (hint.current) clearTimeout(hint.current);
    };
  }, []);

  const onRead = (raw: string) => {
    if (done.current) return;
    const code = parsePairQr(raw);
    if (!code) {
      setNotSalem(true);
      if (hint.current) clearTimeout(hint.current);
      hint.current = setTimeout(() => setNotSalem(false), 3000);
      return;
    }
    done.current = true;
    router.replace({ pathname: '/link/join', params: { code } });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <Image source={require('@/assets/brand/wordmark-white.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="Salem" />
      <View style={styles.header}>
        <Pressable onPress={safeBack} style={styles.close} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('ps.close')}>
          <Feather name="x-circle" size={20} color="#ffffff" />
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>{t('ps.title')}</Text>
        <View style={styles.spacer} />
      </View>
      <View style={styles.instructions}>
        <Text style={styles.headline} accessibilityRole="header">{t('ps.headline')}</Text>
        <Text style={styles.sub}>{t('ps.sub')}</Text>
      </View>
      <View style={styles.target}>
        <View style={styles.feed}>
          {camera === 'on' ? (
            <Camera
              style={StyleSheet.absoluteFill}
              scanBarcode
              allowedBarcodeTypes={['qr']}
              onReadCode={(e) => onRead(e.nativeEvent.codeStringValue)}
              onError={() => setCamera('off')}
              accessibilityLabel={t('ps.camera')}
            />
          ) : camera === 'off' ? (
            <View style={styles.offBox}>
              <Feather name="camera-off" size={28} color="#8a90b8" />
              <Text style={styles.feedText}>{t('ps.noCamera')}</Text>
              <Pressable onPress={() => Linking.openSettings().catch(() => {})} style={styles.settings} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.settingsText}>{t('ps.openSettings')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
      {notSalem ? <Text style={styles.notSalem} accessibilityLiveRegion="polite">{t('ps.notSalem')}</Text> : null}
      <Pressable onPress={() => router.replace('/link/join')} style={({ pressed }) => [styles.manual, pressed && { opacity: 0.8 }]} accessibilityRole="button">
        <KeyboardIcon size={20} color="#ffffff" />
        <Text style={styles.manualText}>{t('ps.manual')}</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#261cc1', alignItems: 'center' },
  // Wordmark 229 × 83 at (76, 79) — 32 under the 47 status bar.
  logo: { width: 229, height: 83, marginTop: 32, alignSelf: 'flex-start', marginStart: 76 },
  // Header row px24 py12 at y 150 (overlaps the wordmark's foot by 12 in the frame).
  header: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12, marginTop: -12 },
  close: { width: 36, height: 36, borderRadius: 100, backgroundColor: '#2b2b30', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fontFor(700), fontSize: 16, color: '#ffffff' },
  spacer: { width: 36, height: 36 },
  // Instructions pt40 px32 gap12: 24 extra-bold, then 15/22 regular w300.
  instructions: { alignItems: 'center', paddingTop: 40, paddingHorizontal: 32, gap: 12, minHeight: 125 },
  headline: { fontFamily: fontFor(800), fontSize: 24, color: '#ffffff', textAlign: 'center' },
  sub: { fontFamily: fontFor(400), fontSize: 15, lineHeight: 22, color: '#ffffff', textAlign: 'center', width: 300 },
  // Target 240 square, 4 px dashed #3a9aff, r24, 60 under the instructions; black 224 × 209 r11 inside.
  target: { marginTop: 60, width: 240, height: 240, borderRadius: 24, borderWidth: 4, borderStyle: 'dashed', borderColor: '#3a9aff', backgroundColor: 'rgba(255,255,255,0.03)', alignItems: 'center', justifyContent: 'center' },
  feed: { width: 224, height: 209, borderRadius: 11, backgroundColor: '#000000', overflow: 'hidden' },
  offBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 20 },
  feedText: { fontFamily: fontFor(500), fontSize: 13, lineHeight: 19, color: '#c9ccdc', textAlign: 'center' },
  settings: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: '#3a9aff', justifyContent: 'center' },
  settingsText: { fontFamily: fontFor(600), fontSize: 13, color: '#ffffff' },
  notSalem: { marginTop: 14, marginHorizontal: 32, fontFamily: fontFor(500), fontSize: 14, lineHeight: 20, color: '#ffffff', textAlign: 'center' },
  // "Or enter code manually" p12 gap8, 15 semi-bold, 50 under the box.
  manual: { marginTop: 24, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, minHeight: 48 },
  manualText: { fontFamily: fontFor(600), fontSize: 15, color: '#ffffff' },
});
