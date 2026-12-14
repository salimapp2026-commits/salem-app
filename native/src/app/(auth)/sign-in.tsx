// Sign-in screen, styled to match the Salem visual identity (indigo field,
// filled icon badges, white pill inputs, white pill CTA, smile beneath).
// Email + password is the primary path. If the email isn't confirmed yet, a
// "send the email again" link appears (founder, 2026-11-30: new confirmation
// emails often land in Spam, so people think nothing was sent).
import { useEffect, useState } from 'react';
import { Alert, StyleSheet } from 'react-native';
import { Text } from '@/components/Text';
import { useRouter } from '@/navigation/router';
import {
  AuthButton,
  AuthField,
  AuthLink,
  AuthScreen,
  AuthSmile,
} from '@/components/AuthShell';
import { supabase } from '@/lib/supabase';
import { authErrorKey, resendConfirmation, resetPasswordForEmail } from '@/lib/auth';
import { type } from '@/theme/tokens';
import { t } from '@/lib/i18n';

export default function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // Supabase allows one confirmation email a minute per address.
  const [resendWait, setResendWait] = useState(0);

  useEffect(() => {
    if (resendWait <= 0) return;
    const id = setTimeout(() => setResendWait((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendWait]);

  const showError = (e: unknown) => {
    const key = authErrorKey(e);
    setErrorKey(key);
    setError(t(key));
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    setErrorKey(null);
    const { error: err } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setBusy(false);
    if (err) {
      showError(err);
      return;
    }
    router.replace('/');
  };

  const onForgotPassword = async () => {
    const target = email.trim();
    if (!target) {
      setError(t('auth.enterEmailFirst'));
      return;
    }
    try {
      await resetPasswordForEmail(target);
      Alert.alert(
        t('auth.resetSentTitle'),
        t('auth.resetSentBody').replace('{email}', target),
      );
    } catch (e) {
      showError(e);
    }
  };

  const onResend = async () => {
    const target = email.trim();
    if (!target || resendWait > 0) return;
    setResendWait(60);
    try {
      await resendConfirmation(target);
      Alert.alert(t('auth.resendSentTitle'), t('auth.resendSentBody').replace('{email}', target));
    } catch (e) {
      showError(e);
    }
  };

  const unconfirmed = errorKey === 'auth.error.emailNotConfirmed' && email.trim() !== '';

  return (
    <AuthScreen>
      <AuthField
        icon="mail"
        label="email or phone number"
        placeholder="enter your email or phone number"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      <AuthField
        icon="lock-closed"
        label="password"
        placeholder="enter your password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
      />

      {error ? <Text style={styles.error}>{error}</Text> : null}
      {unconfirmed ? (
        <AuthLink
          label={resendWait > 0 ? `send the email again (${resendWait}s)` : 'send the email again'}
          onPress={onResend}
        />
      ) : null}

      <AuthButton
        label="sign in"
        onPress={submit}
        loading={busy}
        disabled={!email || !password}
      />

      <AuthSmile />

      <AuthLink label="forgot password?" onPress={onForgotPassword} />
      <AuthLink
        label="sign in with phone number"
        onPress={() => router.push('/(auth)/phone-sign-in')}
      />
      <AuthLink
        label="create account"
        onPress={() => router.push('/(auth)/sign-up')}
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
});
