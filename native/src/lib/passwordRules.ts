// The rule for a new password, shared by "create account" and "set a new password"
// (auth-callback). Pure — no imports — so it is tested without a phone.

export const MIN_PASSWORD_LENGTH = 8;

/** The i18n key of what's wrong with a new password and its confirmation, or null if fine. */
export function newPasswordProblem(
  password: string,
  confirm: string,
): 'auth.callback.passwordTooShort' | 'auth.callback.passwordMismatch' | null {
  if (password.length < MIN_PASSWORD_LENGTH) return 'auth.callback.passwordTooShort';
  if (password !== confirm) return 'auth.callback.passwordMismatch';
  return null;
}
