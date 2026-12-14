// Pieces of the two 14 Dec frames "Profile settings" (199:395) and "Language and
// accessibility" (199:694): section titles, white cards, detail rows, big buttons.
import type { ReactNode } from 'react';
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { Text } from '@/components/Text';
import { RowArrow, SparkleIcon } from '@/components/icons';
import { colors, fontFor } from '@/theme/tokens';

export const SectionTitle = ({ children, big }: { children: string; big?: boolean }) => (
  <Text style={[styles.section, big && styles.sectionBig]} accessibilityRole="header">{children}</Text>
);

export const WhiteCard = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.card, style]}>{children}</View>
);

export const Divider = () => <View style={styles.divider} />;

/** Icon tile · title + line · arrow (or a switch). With onPress the whole row is the button. */
export function DetailRow({ icon, title, sub, right, onPress, danger, badge }: {
  icon: ReactNode;
  title: string;
  sub?: string | null;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  badge?: number;
}) {
  const body = (
    <>
      <View style={[styles.tile, danger && styles.tileDanger]}>{icon}</View>
      <View style={styles.text}>
        <Text style={[styles.title, danger && { color: DANGER }]}>{title}</Text>
        {sub ? <Text style={styles.sub}>{sub}</Text> : null}
      </View>
      {badge ? <View style={styles.badge}><Text style={styles.badgeText}>{badge > 99 ? '99+' : badge}</Text></View> : null}
      {right ?? (onPress ? <RowArrow /> : null)}
    </>
  );
  if (!onPress) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button"
      accessibilityLabel={[title, sub, badge ? String(badge) : null].filter(Boolean).join('. ')}>
      {body}
    </Pressable>
  );
}

/** The "more" rows: sparkle · title · arrow, each on its own card. */
export function SparkleRow({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, styles.sparkle, pressed && styles.pressed]} accessibilityRole="button">
      <SparkleIcon size={20} />
      <Text style={[styles.title, styles.flex]}>{title}</Text>
      <RowArrow />
    </Pressable>
  );
}

export function BigButton({ label, onPress, kind = 'lavender', icon, disabled }: {
  label: string;
  onPress: () => void;
  kind?: 'lavender' | 'navy' | 'white';
  icon?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [styles.button, styles[kind], (pressed || disabled) && styles.pressed]}>
      <Text style={[styles.buttonText, kind === 'navy' && { color: colors.surface }]}>{label}</Text>
      {icon}
    </Pressable>
  );
}

const DANGER = '#b3261e';

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.85 },
  section: { marginHorizontal: 27, fontFamily: fontFor(700), fontSize: 20, lineHeight: 32, color: colors.textInverse, textAlign: 'left' },
  sectionBig: { marginHorizontal: 40, fontSize: 24, lineHeight: 40 },
  card: { marginHorizontal: 27, backgroundColor: colors.surface, borderRadius: 16, padding: 20, gap: 12 },
  divider: { height: 1, backgroundColor: '#e3e5ee' },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.periwinkle, alignItems: 'center', justifyContent: 'center' },
  tileDanger: { backgroundColor: '#fdecea' },
  text: { flex: 1, gap: 2 },
  title: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 28, color: colors.cardInk, textAlign: 'left' },
  sub: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.slateInk, textAlign: 'left' },
  badge: { minWidth: 24, borderRadius: 12, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: colors.navyInk, alignItems: 'center' },
  badgeText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: colors.surface },
  sparkle: { minHeight: 88, flexDirection: 'row', alignItems: 'center', gap: 14 },
  button: { minHeight: 60, borderRadius: 16, paddingHorizontal: 18, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  lavender: { backgroundColor: colors.periwinkle },
  navy: { backgroundColor: colors.navyInk },
  white: { backgroundColor: colors.surface },
  buttonText: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27, color: colors.navyInk, textAlign: 'center' },
});
