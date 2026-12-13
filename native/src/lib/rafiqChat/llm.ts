// Rafiq chat with the language model (rafiq-chat edge function, step34a/b). Elders only,
// test accounts only until the privacy policy is updated (app_config rafiq_llm.access),
// and only after the elder's Allow (Rafiq's first message in the chat, step34e).
//
// The phone never talks to the model: it sends the elder's text to rafiq-chat, which
// runs the crisis checks, the model, the safety filter and the plan/mood extraction.
// If the call fails for any reason, the chat falls back to the built-in replies
// (useRafiqChat), so Rafiq always answers.
import { useQuery } from '@tanstack/react-query';
import { EXPO_PUBLIC_SUPABASE_ANON_KEY, EXPO_PUBLIC_SUPABASE_URL } from '@env';
import { supabase } from '@/lib/supabase';

export type RafiqLlmState = {
  /** this account may use the model chat (elder + test-only gate) */
  available: boolean;
  /** the elder said yes on the consent screen */
  enabled: boolean;
  moodShared: boolean;
  imagesShared: boolean;
  gender: 'male' | 'female' | null;
  /** the elder pressed شغّل on the consent screen WITH the family line (step34d). Before
   *  step34d is applied the column doesn't exist: treated as true (nothing to re-ask). */
  familyAck: boolean;
};

/** "مش دلوقتي" on the consent screen: not asked again for 7 days. */
export const consentLaterKey = (userId: string | undefined) => `rafiq_consent_later:${userId ?? ''}`;
export const CONSENT_LATER_MS = 7 * 24 * 3600_000;

export const rafiqLlmKey = (userId: string | undefined) => ['rafiq_llm', userId] as const;

export function useRafiqLlm(userId: string | undefined, isElder: boolean) {
  return useQuery<RafiqLlmState>({
    queryKey: rafiqLlmKey(userId),
    enabled: !!userId && isElder,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const cols = 'gender, rafiq_chat_enabled, rafiq_mood_sharing_enabled, rafiq_image_sharing_enabled';
      const [avail, withAck] = await Promise.all([
        supabase.rpc('rafiq_llm_available'),
        supabase.from('profiles').select(`${cols}, rafiq_family_ack_at`).eq('id', userId!).maybeSingle(),
      ]);
      // step34d not applied yet → the column is missing: read without it.
      const prof = withAck.error ? await supabase.from('profiles').select(cols).eq('id', userId!).maybeSingle() : withAck;
      const p = (prof.data ?? {}) as Record<string, unknown>;
      const g = p.gender === 'male' || p.gender === 'female' ? p.gender : null;
      return {
        available: avail.data === true,
        enabled: p.rafiq_chat_enabled === true,
        moodShared: p.rafiq_mood_sharing_enabled === true,
        imagesShared: p.rafiq_image_sharing_enabled === true,
        gender: g,
        familyAck: withAck.error ? true : !!p.rafiq_family_ack_at,
      };
    },
  });
}

import { type RafiqAnswer, toAnswer } from './answer';
import { TIMEOUT_MS, waitFor } from './wait';
export { type RafiqAnswer, toAnswer };


async function call(body: Record<string, unknown>, timeoutMs = TIMEOUT_MS, fn = 'rafiq-chat'): Promise<{ status: number; body: unknown }> {
  const { data: s } = await supabase.auth.getSession();
  const token = s.session?.access_token;
  if (!token) return { status: 401, body: null };
  const url = `${EXPO_PUBLIC_SUPABASE_URL}/functions/v1/${fn}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

/** One elder message → Rafiq's reply from the model (or a reason to fall back). */
export async function askRafiq(text: string, confirmId?: string): Promise<RafiqAnswer> {
  const r = await call(confirmId ? { text, confirm_id: confirmId } : { text }, waitFor(text));
  return toAnswer(r.status, r.body);
}

/** D2: a photo for Rafiq. Uploaded to the elder's own folder in rafiq-images (private bucket,
 *  JPEG ≤ 3 MB); rafiq-chat reads it once and deletes it, except a lab result or an X-ray,
 *  which is kept in the elder's medical file. Returns a reason to fall back on any failure. */
export async function askRafiqPhoto(userId: string, photo: { uri: string; mimeType?: string }, caption = ''): Promise<RafiqAnswer> {
  if (photo.mimeType && !/^image\/jpe?g$/i.test(photo.mimeType)) return toAnswer(415, null);   // the bucket takes JPEG only
  const { readFileBytes } = await import('@/lib/pickImages');
  let bytes: ArrayBuffer;
  try { bytes = await readFileBytes(photo.uri); } catch { return toAnswer(0, null); }
  if (bytes.byteLength > 3_000_000) return toAnswer(413, null);
  const rand = Math.random().toString(16).slice(2, 10);
  const path = `${userId}/${Date.now()}-${rand}.jpg`;
  const up = await supabase.storage.from('rafiq-images').upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (up.error) return toAnswer(0, null);
  const r = await call({ text: caption, image_path: path }, 45_000);
  // rafiq-chat deletes the photo itself once it has read it. If the call never got
  // there (no network, timeout, server error), delete it here so it isn't left behind.
  if (r.status === 0 || r.status >= 500) await supabase.storage.from('rafiq-images').remove([path]).then(() => undefined, () => undefined);
  return toAnswer(r.status, r.body);
}

/** Boots rafiq-chat so the first message doesn't pay the cold start. Fire and forget. */
export function warmUpRafiq(): void {
  void call({ warmup: true }, 10_000);
}

/** The consent screen's "شغّل" and the Settings switches. gender only when chosen.
 *  familyAck: only the consent screen (it shows the family line) sets it. */
export async function saveRafiqConsent(userId: string, o: { chat: boolean; mood: boolean; images: boolean; voice?: boolean; gender?: 'male' | 'female'; familyAck?: boolean }): Promise<void> {
  if (o.gender) {
    const { error } = await supabase.from('profiles').update({ gender: o.gender }).eq('id', userId);
    if (error) throw error;
  }
  // Voice is its own choice: a save that doesn't mention it keeps what the elder chose (it used
  // to send false and switch voice off on every save).
  let voice = o.voice;
  if (voice === undefined) {
    const { data } = await supabase.from('profiles').select('rafiq_voice_enabled').eq('id', userId).maybeSingle();
    voice = (data as { rafiq_voice_enabled?: boolean } | null)?.rafiq_voice_enabled === true;
  }
  const args = { p_chat: o.chat, p_mood: o.chat && o.mood, p_images: o.chat && o.images, p_voice: o.chat && voice };
  let { error } = await supabase.rpc('set_rafiq_consent', o.familyAck ? { ...args, p_family_ack: true } : args);
  // step34d not applied yet: the 5-argument function doesn't exist → save without the ack.
  if (error && o.familyAck && error.code === 'PGRST202') ({ error } = await supabase.rpc('set_rafiq_consent', args));
  if (error) throw error;
}

// ── Rafiq chat for caregivers (step34d, rafiq-family-chat) ─────────────────────
// Text only, the elder's medicines and readings only. Only when the elder said yes (with
// the family line) AND this caregiver said yes (Allow in the chat); otherwise the
// caregiver keeps the rule-based Rafiq.

export type RafiqFamilyState = { available: boolean; enabled: boolean };
export const rafiqFamilyKey = (userId: string | undefined, elderId: string | undefined) => ['rafiq_family_llm', userId, elderId] as const;
export const familyConsentLaterKey = (userId: string | undefined) => `rafiq_family_consent_later:${userId ?? ''}`;

export function useRafiqFamilyLlm(userId: string | undefined, elderId: string | undefined, isFamily: boolean) {
  return useQuery<RafiqFamilyState>({
    queryKey: rafiqFamilyKey(userId, elderId),
    enabled: !!userId && !!elderId && isFamily,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rafiq_family_llm_status', { p_elder: elderId! });
      const s = (error ? null : data) as Partial<RafiqFamilyState> | null;   // not applied yet → off
      return { available: s?.available === true, enabled: s?.enabled === true };
    },
  });
}

/** One caregiver question about this elder → Rafiq's reply (or a reason to fall back). */
export async function askRafiqFamily(elderId: string, text: string, confirmId?: string): Promise<RafiqAnswer> {
  const r = await call(confirmId ? { elder_id: elderId, text, confirm_id: confirmId } : { elder_id: elderId, text }, waitFor(text), 'rafiq-family-chat');
  return toAnswer(r.status, r.body);
}

/** step34g: a photo for Rafiq from a caregiver. Sent in the request (base64 JPEG ≤ 3 MB), never
 *  uploaded: rafiq-family-chat reads it once and keeps only a short note for food / anything
 *  else (follow-up questions), nothing for medical photos. */
export async function askRafiqFamilyPhoto(elderId: string, photo: { uri: string; mimeType?: string }, caption = ''): Promise<RafiqAnswer> {
  if (photo.mimeType && !/^image\/jpe?g$/i.test(photo.mimeType)) return toAnswer(415, null);
  const { readFileBase64 } = await import('@/lib/pickImages');
  let b64: string;
  try { b64 = await readFileBase64(photo.uri); } catch { return toAnswer(0, null); }
  if (b64.length * 0.75 > 3_000_000) return toAnswer(413, null);
  const r = await call({ elder_id: elderId, text: caption, image_b64: b64 }, 45_000, 'rafiq-family-chat');
  return toAnswer(r.status, r.body);
}

export function warmUpRafiqFamily(): void {
  void call({ warmup: true }, 10_000, 'rafiq-family-chat');
}

export async function saveRafiqFamilyConsent(on: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_rafiq_family_consent', { p_on: on });
  if (error) throw error;
}
