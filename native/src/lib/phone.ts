// The phone number a person types in Settings → the +country form Salem stores
// (profiles.phone_e164, used by the circle's "Call" buttons). Pure, tested by vitest.

/** '' → null (no number); a number Salem can call → "+20…"; anything else → undefined. */
export function toE164(typed: string): string | null | undefined {
  // Arabic digits are fine: ٠١٢… → 012…
  let s = typed.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\s\-().‎‏]/g, '');
  if (!s) return null;
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^01\d{9}$/.test(s)) s = `+20${s.slice(1)}`;   // an Egyptian mobile written the local way
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : undefined;
}

/** "+201001234567" → "+20 100 123 4567" (Egyptian mobiles; others as stored). */
export function prettyPhone(e164: string): string {
  return e164.replace(/^\+20(1\d{2})(\d{3})(\d{4})$/, '+20 $1 $2 $3');
}
