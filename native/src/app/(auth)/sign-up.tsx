// Create-account screen in the Salem visual identity: full name, email or phone
// number, and — for an email — a password typed twice (founder, 2026-11-26).
// An email account is created with Supabase signUp (email + password); Supabase
// emails a confirmation link, and once it's opened the person signs in with that
// password. The display name rides along in user metadata so handle_new_user can
// seed the profile. A phone number still goes to the SMS code screen (no password).
//
// Figma "Create an account" (187:1758) is the first step: wordmark, one email field,
// black Continue, "or", Continue with Google / Apple, and the terms line. Continue then
// asks for what an account still needs (name, password twice, the privacy tick).
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { useRouter } from '@/navigation/router';
import {
  AuthButton,
  AuthField,
  AuthHeading,
  AuthLink,
  AuthScreen,
  AuthSmile,
} from '@/components/AuthShell';
import { authErrorKey, normalizePhone, ProviderOffError, signInWithProvider, signUpWithEmail } from '@/lib/auth';
import { GoogleLogo } from '@/components/icons';
import { newPasswordProblem } from '@/lib/passwordRules';
import { t } from '@/lib/i18n';
import { colors, fontFor, type } from '@/theme/tokens';

// One field accepts either form, so we route on content: anything containing
// "@" is treated as an email (password sign-up), anything else as a phone number
// (SMS OTP, continued on the phone screen).
function looksLikeEmail(value: string): boolean {
  return value.includes('@');
}

export default function SignUp() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Required: the privacy policy (src/lib/privacyPolicy.ts). Saved with the account.
  const [agreed, setAgreed] = useState(false);
  // 'start' = the Figma frame; 'details' = name, password and the privacy tick.
  const [step, setStep] = useState<'start' | 'details'>('start');
  const [oauthBusy, setOauthBusy] = useState<'google' | 'apple' | null>(null);

  // A phone number signs up with an SMS code, so the password fields only show
  // until the field clearly holds a phone number.
  const isPhone = contact.trim() !== '' && !looksLikeEmail(contact.trim());

  const toDetails = () => {
    setError(null);
    const value = contact.trim();
    if (!value) {
      setError(t('auth.enterContact'));
      return;
    }
    if (looksLikeEmail(value) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError(t('auth.badEmail'));
      return;
    }
    setStep('details');
  };

  const withProvider = async (provider: 'google' | 'apple') => {
    if (oauthBusy) return;
    setError(null);
    setOauthBusy(provider);
    try {
      await signInWithProvider(provider);
    } catch (e) {
      setError(e instanceof ProviderOffError ? t(provider === 'google' ? 'auth.googleOff' : 'auth.appleOff') : t(authErrorKey(e)));
    } finally {
      setOauthBusy(null);
    }
  };

  const submit = async () => {
    setError(null);
    const value = contact.trim();
    if (looksLikeEmail(value)) {
      const problem = newPasswordProblem(password, confirm);
      if (problem) {
        setError(t(problem));
        return;
      }
    }
    setBusy(true);
    try {
      if (looksLikeEmail(value)) {
        const data = await signUpWithEmail({
          email: value,
          password,
          displayName: name.trim(),
        });
        // With email confirmation on (salem-prod), there's no session until the
        // link is opened; without it, the account is signed in at once.
        if (data.session) router.replace('/');
        else setSent(true);
      } else {
        // Phone path — hand off to the OTP screen with the number prefilled.
        const e164 = normalizePhone(value, '+20');
        router.push({
          pathname: '/(auth)/phone-sign-in',
          params: { phone: e164, name: name.trim(), agreed: '1' },
        });
      }
    } catch (e) {
      setError(t(authErrorKey(e)));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <AuthScreen>
        <View style={styles.center}>
          <Text style={styles.sentTitle}>check your email</Text>
          <Text style={styles.sentBody}>
            we sent a confirmation link to {contact.trim()}. open it, then sign in
            with your email and the password you just chose.
          </Text>
          <Text style={styles.sentBody}>
            not there? check your spam or promotions folder.
          </Text>
          <View style={styles.sentCta}>
            <AuthButton
              label="back to sign in"
              onPress={() => router.replace('/(auth)/sign-in')}
            />
          </View>
          <AuthSmile />
        </View>
      </AuthScreen>
    );
  }

  if (step === 'start') {
    return (
      <AuthScreen showWordmark={false}>
        <Image
          source={require('@/assets/brand/wordmark-white.png')}
          style={styles.wordmark}
          resizeMode="contain"
          accessibilityLabel="Salem"
        />
        <View style={styles.content}>
          <View style={styles.copy}>
            <Text style={styles.copyTitle} accessibilityRole="header">{t('auth.createTitle')}</Text>
            <Text style={styles.copySub}>{t('auth.createSubEmail')}</Text>
          </View>
          <View style={styles.inputButton}>
            <TextInput
              value={contact}
              onChangeText={(v) => { setContact(v); setError(null); }}
              placeholder="email@domain.com"
              placeholderTextColor={colors.authPlaceholder}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              onSubmitEditing={toDetails}
              style={styles.field}
              accessibilityLabel={t('auth.contactLabel')}
            />
            <Pressable onPress={toDetails} hitSlop={4} style={({ pressed }) => [styles.black, pressed && styles.pressed]}
              accessibilityRole="button">
              <Text style={styles.blackText}>{t('common.continue')}</Text>
            </Pressable>
          </View>
          {error ? <Text style={styles.startError} accessibilityLiveRegion="polite">{error}</Text> : null}
          <View style={styles.divider}>
            <View style={styles.rule} />
            <Text style={styles.or}>{t('auth.or')}</Text>
            <View style={styles.rule} />
          </View>
          <View style={styles.socials}>
            <Pressable onPress={() => withProvider('google')} hitSlop={4} style={({ pressed }) => [styles.social, pressed && styles.pressed]}
              accessibilityRole="button" accessibilityLabel={t('auth.withGoogle')}>
              {oauthBusy === 'google' ? <ActivityIndicator color="#000000" /> : <GoogleLogo size={20} />}
              <Text style={styles.socialText}>{t('auth.withGoogle')}</Text>
            </Pressable>
            <Pressable onPress={() => withProvider('apple')} hitSlop={4} style={({ pressed }) => [styles.social, pressed && styles.pressed]}
              accessibilityRole="button" accessibilityLabel={t('auth.withApple')}>
              {oauthBusy === 'apple' ? <ActivityIndicator color="#000000" /> : (
                <Image source={require('@/assets/brand/apple-logo.png')} style={styles.appleLogo} resizeMode="contain" />
              )}
              <Text style={styles.socialText}>{t('auth.withApple')}</Text>
            </Pressable>
          </View>
          <Text style={styles.terms}>
            {t('auth.termsLead')}
            <Text style={styles.termsLink} onPress={() => router.push('/legal/terms')} accessibilityRole="link">{t('auth.terms')}</Text>
            {t('auth.termsAnd')}
            <Text style={styles.termsLink} onPress={() => router.push('/legal/privacy')} accessibilityRole="link">{t('auth.privacy')}</Text>
          </Text>
        </View>
        <View style={styles.spacer} />
        {/* Not in the frame, kept: the way back to sign in. */}
        <AuthLink
          label="already have an account? sign in"
          onPress={() => router.replace('/(auth)/sign-in')}
        />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <AuthHeading title={t('auth.createTitle')} subtitle={contact.trim()} />
      <AuthField
        icon="person"
        label="full name"
        placeholder="enter your full name"
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
      />
      {isPhone ? null : (
        <>
          <AuthField
            icon="lock-closed"
            label="create password"
            placeholder="at least 8 characters"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
          />
          <AuthField
            icon="lock-closed"
            label="confirm password"
            placeholder="type the password again"
            value={confirm}
            onChangeText={setConfirm}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
          />
        </>
      )}

      <View style={styles.agreeRow}>
        <Pressable
          onPress={() => setAgreed((a) => !a)}
          hitSlop={8}
          style={styles.agreeTap}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: agreed }}
          aria-checked={agreed}
          accessibilityLabel="I agree to Salem's privacy policy"
        >
          <View style={[styles.box, agreed && styles.boxOn]}>{agreed ? <Text style={styles.tick}>✓</Text> : null}</View>
          <Text style={styles.agreeText}>I agree to Salem's privacy policy · موافق على سياسة الخصوصية</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/legal/privacy')} hitSlop={8} accessibilityRole="link">
          <Text style={styles.readLink}>read it · اقراها</Text>
        </Pressable>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <AuthButton
        label={t('auth.createButton')}
        onPress={submit}
        loading={busy}
        disabled={!agreed || !name.trim() || !contact.trim() || (!isPhone && (!password || !confirm))}
      />

      <AuthSmile />

      <View style={styles.spacer} />
      <AuthLink label={t('auth.differentContact')} onPress={() => { setError(null); setStep('start'); }} />
      <AuthLink
        label="already have an account? sign in"
        onPress={() => router.replace('/(auth)/sign-in')}
      />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  // Figma 187:1758 (393 wide): wordmark 229 × 83 at (75, 93); the 327-wide column
  // starts at y 235 (the frame centres it); 24 between groups; 40-high field and buttons.
  // AuthScreen already pads 24 at the sides and 44 at the top, under the 54 safe area.
  wordmark: { width: 229, height: 83, alignSelf: 'center', left: 5, marginTop: 2 },
  content: { width: 327, alignSelf: 'center', marginTop: 59, gap: 24 },
  copy: { alignItems: 'center', gap: 2 },
  copyTitle: { fontFamily: fontFor(600), fontSize: 16, lineHeight: 24, color: colors.textInverse, textAlign: 'center' },
  copySub: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 21, color: colors.textInverse, textAlign: 'center' },
  inputButton: { gap: 16 },
  field: {
    minHeight: 40, backgroundColor: colors.surface, borderRadius: 8, borderWidth: 1, borderColor: colors.divider,
    paddingHorizontal: 16, paddingVertical: 8, fontFamily: fontFor(400), fontSize: 14, color: colors.textPrimary,
  },
  black: { minHeight: 40, borderRadius: 8, backgroundColor: colors.authButton, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  blackText: { fontFamily: fontFor(500), fontSize: 14, lineHeight: 20, color: colors.textInverse },
  pressed: { opacity: 0.85 },
  startError: { fontFamily: fontFor(500), fontSize: 14, lineHeight: 20, color: colors.textInverse, textAlign: 'center', marginTop: -8, marginBottom: -8 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rule: { flex: 1, height: 1, backgroundColor: '#e6e6e6' },
  or: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 20, color: '#828282', textAlign: 'center' },
  socials: { gap: 8 },
  social: {
    minHeight: 40, borderRadius: 8, backgroundColor: '#eeeeee',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  socialText: { fontFamily: fontFor(500), fontSize: 14, lineHeight: 20, color: '#000000' },
  appleLogo: { width: 20, height: 20 },
  terms: { fontFamily: fontFor(400), fontSize: 12, lineHeight: 18, color: colors.authFine, textAlign: 'center' },
  termsLink: { color: colors.textInverse, textDecorationLine: 'underline' },
  error: {
    ...type.body,
    color: '#ffffff',
    textAlign: 'center',
    marginBottom: 12,
  },
  spacer: { flex: 1, minHeight: 12 },
  agreeRow: { gap: 6, marginBottom: 14 },
  agreeTap: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  box: { width: 28, height: 28, borderRadius: 6, borderWidth: 2, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: '#ffffff' },
  tick: { fontSize: 18, fontWeight: '700', color: '#261cc1' },
  agreeText: { ...type.body, color: '#ffffff', flex: 1 },
  readLink: { ...type.body, color: '#ffffff', textDecorationLine: 'underline', marginLeft: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  sentTitle: { ...type.title, color: '#ffffff' },
  sentBody: {
    ...type.bodyLarge,
    color: '#ffffff',
    textAlign: 'center',
    opacity: 0.92,
  },
  sentCta: { alignSelf: 'stretch', marginTop: 8, marginBottom: 8 },
});
