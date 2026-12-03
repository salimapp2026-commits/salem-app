// Create account / set a new password: the password typed twice (native/src/lib/passwordRules.ts).
import { describe, expect, it } from 'vitest';
import { MIN_PASSWORD_LENGTH, newPasswordProblem } from '../native/src/lib/passwordRules';

describe('newPasswordProblem', () => {
  it('needs at least 8 characters', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(newPasswordProblem('', '')).toBe('auth.callback.passwordTooShort');
    expect(newPasswordProblem('1234567', '1234567')).toBe('auth.callback.passwordTooShort');
  });

  it('the two passwords must match exactly', () => {
    expect(newPasswordProblem('long-enough', 'long-enougH')).toBe('auth.callback.passwordMismatch');
    expect(newPasswordProblem('long-enough', 'long-enough ')).toBe('auth.callback.passwordMismatch');
  });

  it('too short is reported before a mismatch', () => {
    expect(newPasswordProblem('short', 'other')).toBe('auth.callback.passwordTooShort');
  });

  it('a long-enough matching pair is fine', () => {
    expect(newPasswordProblem('12345678', '12345678')).toBeNull();
    expect(newPasswordProblem('كلمة سر طويلة', 'كلمة سر طويلة')).toBeNull();
  });
});

describe('the keys exist in both languages', async () => {
  const { readFileSync } = await import('node:fs');
  const i18n = readFileSync(new URL('../native/src/lib/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['auth.callback.passwordTooShort', 'auth.callback.passwordMismatch', 'auth.error.weakPassword', 'auth.resendSentTitle', 'auth.resendSentBody']) {
    it(key, () => expect(i18n.split(`'${key}':`).length - 1).toBe(2));
  }
});
