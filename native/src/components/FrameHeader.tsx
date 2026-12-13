// The December frames' header (Medicines 187:2767, Care Circle, Trends, Band…): a white
// back circle 40 at (19, 67) and the white wordmark 238 × 86 at (154, 50), measured from
// the top of the screen (the safe area supplies the first 47). Optional big title at y 142.
// size="large" is the Care Circle chat frame (187:931): back 44 at (20, 74), wordmark
// 201 × 73 at (196, 74), title 36 at y 133, subtitle at 191.
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@react-native-vector-icons/feather';
import { t } from '@/lib/i18n';
import { safeBack } from '@/lib/nav';
import { colors, fontFor, shadow } from '@/theme/tokens';

export function FrameHeader({ title, subtitle, onBack = safeBack, size = 'default' }: { title?: string; subtitle?: string | null; onBack?: () => void; size?: 'default' | 'large' }) {
  const L = size === 'large';
  return (
    <>
      <View style={[styles.top, L && large.top]}>
        <Pressable onPress={onBack} style={[styles.back, L && large.back]} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.back')}>
          <Feather name="arrow-left" size={L ? 18 : 16} color={colors.inkDeep} />
        </Pressable>
        <Image source={require('@/assets/brand/wordmark-white.png')} style={[styles.wordmark, L && large.wordmark]} resizeMode="contain" accessibilityLabel="Salem" />
      </View>
      {title ? <Text style={[styles.title, L && large.title]} accessibilityRole="header">{title}</Text> : null}
      {subtitle ? <Text style={[styles.subtitle, L && large.subtitle]}>{subtitle}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  top: { height: 95 },
  back: {
    position: 'absolute', left: 19, top: 20, width: 40, height: 40, borderRadius: 20,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', ...shadow.back,
  },
  wordmark: { position: 'absolute', left: 154, top: 3, width: 238, height: 86 },
  title: { marginLeft: 22, fontFamily: fontFor(700), fontSize: 32, lineHeight: 51, color: colors.textInverse, textAlign: 'left' },
  subtitle: { marginLeft: 22, marginTop: -6, fontFamily: fontFor(400), fontSize: 14, lineHeight: 23, color: colors.textInverse, textAlign: 'left' },
});

const large = StyleSheet.create({
  top: { height: 86 },
  back: { left: 20, top: 27, width: 44, height: 44, borderRadius: 22 },
  wordmark: { left: 196, top: 27, width: 201, height: 73 },
  title: { marginLeft: 19, fontSize: 36, lineHeight: 58 },
  subtitle: { marginLeft: 19, marginTop: 0 },
});
