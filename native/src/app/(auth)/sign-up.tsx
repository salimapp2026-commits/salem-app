// Create-account screen in the Salem visual identity: full name, email or phone
// number, and — for an email — a password typed twice (founder, 2026-11-26).
// An email account is created with Supabase signUp (email + password); Supabase
// emails a confirmation link, and once it's opened the person signs in with that
// password. The display name rides along in user metadata so handle_new_user can
// seed the profile. A phone number still goes to the SMS code screen (no password).
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from '@/navigation/router';
import {
  AuthButton,
  AuthField,
  AuthLink,
  AuthScreen,
  AuthSmile,
} from '@/components/AuthShell';
import { authErrorKey, normalizePhone, signUpWithEmail } from '@/lib/auth';
import { newPasswordProblem } from '@/lib/passwordRules';
import { t } from '@/lib/i18n';
import { type } from '@/theme/tokens';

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

  // A phone number signs up with an SMS code, so the password fields only show
  // until the field clearly holds a phone number.
  const isPhone = contact.trim() !== '' && !looksLikeEmail(contact.trim());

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
          params: { phone: e164, name: name.trim() },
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

  return (
    <AuthScreen>
      <AuthField
        icon="person"
        label="full name"
        placeholder="enter your full name"
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
      />
      <AuthField
        icon="mail"
        label="email or phone number"
        placeholder="enter your email or phone number"
        value={contact}
        onChangeText={setContact}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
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

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <AuthButton
        label="create account"
        onPress={submit}
        loading={busy}
        disabled={!name.trim() || !contact.trim() || (!isPhone && (!password || !confirm))}
      />

      <AuthSmile />

      <View style={styles.spacer} />
      <AuthLink
        label="already have an account? sign in"
        onPress={() => router.replace('/(auth)/sign-in')}
      />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  error: {
    ...type.body,
    color: '#ffffff',
    textAlign: 'center',
    marginBottom: 12,
  },
  spacer: { flex: 1, minHeight: 12 },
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
