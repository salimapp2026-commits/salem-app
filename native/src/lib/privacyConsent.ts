// Who has agreed to which privacy policy. Stored in the account's own metadata
// (privacy_version + privacy_accepted_at): set at sign-up (the required tick) or by
// the "I agree" button that every signed-in account sees once per PRIVACY_VERSION.
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { PRIVACY_VERSION } from '@/lib/privacyPolicy';

export const privacyMeta = () => ({ privacy_version: PRIVACY_VERSION, privacy_accepted_at: new Date().toISOString() });

export function hasAcceptedPrivacy(user: User | null | undefined): boolean {
  return (user?.user_metadata as { privacy_version?: unknown } | undefined)?.privacy_version === PRIVACY_VERSION;
}

export async function acceptPrivacy(): Promise<void> {
  const { error } = await supabase.auth.updateUser({ data: privacyMeta() });
  if (error) throw error;
}
