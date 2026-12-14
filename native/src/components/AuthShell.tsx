// Auth chrome, laid out to the Figma "Create an account" frame (Dec 2026):
// indigo field, wordmark, a centred white heading and subtitle, white 8-radius
// fields with a #e0e0e0 border, a black Continue button, and a grey fine-print
// line. Fields are 48 high (the frame's 40, raised for elders' fingers); each
// keeps a small white label because our form has more than one field.
//
// Auth logic stays in the screens; this module only owns presentation.
import { ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text, TextInput } from '@/components/Text';
import type { Ionicons } from '@react-native-vector-icons/ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fontFor } from '@/theme/tokens';

// Screen background — the indigo used on the identity's app screens, which is
// the app-wide primary so auth and the rest of the app stay in step.
export const AUTH_BG = colors.primary;

export function AuthScreen({
  children,
  showWordmark = true,
}: {
  children: ReactNode;
  showWordmark?: boolean;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {showWordmark ? (
            <Image
              source={require('@/assets/brand/wordmark-white.png')}
              style={styles.wordmark}
              resizeMode="contain"
              accessibilityLabel="Salem"
            />
          ) : null}
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// "Create an account" / "Enter your email to sign up for this app".
export function AuthHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.heading}>
      <Text style={styles.headingTitle} accessibilityRole="header">{title}</Text>
      {subtitle ? <Text style={styles.headingSub}>{subtitle}</Text> : null}
    </View>
  );
}

// Small white label above a white 8-radius field. `icon` is kept for callers
// but no longer drawn (the December frame has no icon badges).
export function AuthField({
  icon: _icon,
  label,
  ...inputProps
}: React.ComponentProps<typeof TextInput> & {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...inputProps}
        style={styles.input}
        placeholderTextColor={colors.authPlaceholder}
        textAlign="left"
      />
    </View>
  );
}

// Black 8-radius Continue button with a white label.
export function AuthButton({
  label,
  onPress,
  loading,
  disabled,
}: {
  label: string;
  onPress?: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const blocked = disabled || loading;
  return (
    <Pressable
      onPress={blocked ? undefined : onPress}
      style={({ pressed }) => [
        styles.cta,
        pressed && !blocked && styles.ctaPressed,
        blocked && styles.ctaDisabled,
      ]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!blocked }}
    >
      {loading ? (
        <ActivityIndicator color={colors.textInverse} />
      ) : (
        <Text style={styles.ctaLabel}>{label}</Text>
      )}
    </Pressable>
  );
}

// Secondary action — plain white text on the indigo field.
export function AuthLink({
  label,
  onPress,
}: {
  label: string;
  onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={8} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

// The smile mark under the form. The December frame has none, so it draws
// nothing; kept so the screens that place it need no change.
export function AuthSmile() {
  return null;
}

// Grey fine print under the buttons ("By clicking continue, you agree …").
export function AuthFinePrint({ children }: { children: ReactNode }) {
  return <Text style={styles.fine}>{children}</Text>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: AUTH_BG },
  flex: { flex: 1 },
  // Wordmark 229×83 near the top, content column 327 wide.
  wordmark: { width: 229, height: 83, alignSelf: 'center', left: 5, marginBottom: 40 },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 44,
    paddingBottom: 28,
    width: '100%',
    maxWidth: 375,
    alignSelf: 'center',
  },
  heading: { alignItems: 'center', gap: 2, marginBottom: 24 },
  headingTitle: { fontFamily: fontFor(600), fontSize: 16, lineHeight: 24, color: colors.textInverse, textAlign: 'center' },
  headingSub: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 21, color: colors.textInverse, textAlign: 'center' },
  field: { marginBottom: 16, gap: 6 },
  label: { fontFamily: fontFor(600), fontSize: 14, lineHeight: 20, color: colors.textInverse },
  input: {
    minHeight: 48,
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.divider,
    paddingHorizontal: 16,
    paddingVertical: 8,
    fontFamily: fontFor(400),
    fontSize: 16,
    color: colors.textPrimary,
  },
  cta: {
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: colors.authButton,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    alignSelf: 'stretch',
    marginTop: 8,
  },
  ctaPressed: { opacity: 0.88 },
  ctaDisabled: { opacity: 0.5 },
  ctaLabel: { fontFamily: fontFor(500), fontSize: 16, lineHeight: 22, color: colors.textInverse, textAlign: 'center' },
  link: { alignSelf: 'center', paddingVertical: 12 },
  linkText: { fontFamily: fontFor(400), fontSize: 15, color: colors.textInverse, textAlign: 'center' },
  fine: { fontFamily: fontFor(400), fontSize: 12, lineHeight: 18, color: colors.authFine, textAlign: 'center', marginTop: 16 },
});
