// Tiny pill that marks a reading as coming from the Salem Band — and, for a band heart-rate
// / oxygen reading below the quality threshold, "Salem Band · beta" (founder, 2026-12-03;
// it used to say "weak signal"). Rule in lib/bandTag.ts.
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { Feather } from '@react-native-vector-icons/feather';
import { bandTagKey } from '@/lib/bandTag';
import { t } from '@/lib/i18n';
import { colors, radius, type } from '@/theme/tokens';

export function SourceTag({
  reading,
}: {
  reading: { source?: string | null; kind?: string; quality?: number | null } | null | undefined;
}) {
  const key = bandTagKey(reading);
  if (!key) return null;
  return (
    <View style={styles.tag} accessibilityLabel={t(key)}>
      <Feather name="watch" size={10} color={colors.accent} />
      <Text style={styles.text}>{t(key)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  text: { ...type.micro, fontSize: 10, color: colors.accent },
});
