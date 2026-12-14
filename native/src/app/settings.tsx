// Account settings — shared across roles. Lets the user:
//   • Update their display name (RLS-allowed self-update on profiles)
//   • Toggle locale (ar/en) with RTL flip on next reload
//   • Adjust accessibility prefs (text scale, voice-first, high contrast)
//   • Change password (re-verifies current password before applying new one)
//   • Sign out
//
// Backend-wise this only uses primitives that already exist:
//   • supabase.from('profiles').update / select on auth.uid()
//   • supabase.auth.signInWithPassword (used as a re-auth gate)
//   • supabase.auth.updateUser({ password })
//
// We deliberately don't re-build push-token registration here — that's owned
// by the role-select onboarding flow.
import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { useRouter } from '@/navigation/router';
import { safeBack } from '@/lib/nav';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pickImages, readFileBytes } from '@/lib/pickImages';
import { FieldScreen, SubHeader } from '@/components/dashboard';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Avatar } from '@/components/Avatar';
import { BandStatusCard } from '@/components/band/BandStatusCard';
import { BleBandSection } from '@/components/band/BleBandSection';
import { HealthConnectSection, SosLocationSection } from '@/components/elder/PhoneSetupSections';
import { useBandStatus } from '@/lib/band';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { consentLaterKey, rafiqLlmKey, saveRafiqConsent, saveRafiqFamilyConsent, useRafiqLlm } from '@/lib/rafiqChat/llm';
import { supabase } from '@/lib/supabase';
import { moodNoticeKey, setMoodNotice, useMoodNotice } from '@/lib/moodNotice';
import { authErrorKey } from '@/lib/auth';
import { confirm } from '@/lib/confirm';
import {
  cancelAccountDeletion,
  downloadAccountData,
  fetchDeletionStatus,
  requestAccountDeletion,
  type DeletionRequest,
} from '@/lib/account';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { familyPrice, parsePrice, PRICE_MAX, PRICE_MIN } from '@/lib/doctorDirectory';
import { LOCALE_PINNED, formatDate, getLocale, setLocale, t, tf, type Locale } from '@/lib/i18n';
import { DetailRow } from '@/components/profileParts';
import { SHOW_OLD_MORE_ROWS } from '@/lib/hiddenUi';
import { elderIdsIManage } from '@/lib/medicines';
import { Feather } from '@react-native-vector-icons/feather';
import { readPrefs, type A11yPrefs } from '@/lib/a11yPrefs';
import { toE164 } from '@/lib/phone';
import { saveA11y, useA11y } from '@/stores/a11yStore';
import { colors, radius, space, touch, type } from '@/theme/tokens';

type ProfileRow = {
  id: string;
  display_name: string | null;
  preferred_locale: string | null;
  a11y_prefs: unknown;
  avatar_url: string | null;
  trend_line_enabled: boolean;
  phone_e164: string | null;
};

export default function Settings() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);
  const userEmail = useAuthStore((s) => s.user?.email);
  const signOut = useAuthStore((s) => s.signOut);
  const isElder = bucketForRole(useAuthStore((s) => s.role)) === 'elder';
  const isDoctor = bucketForRole(useAuthStore((s) => s.role)) === 'doctor';

  const profile = useQuery({
    queryKey: ['profile-self', userId],
    enabled: !!userId,
    queryFn: async (): Promise<ProfileRow> => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, display_name, preferred_locale, a11y_prefs, avatar_url, trend_line_enabled, phone_e164')
        .eq('id', userId!)
        .maybeSingle();
      if (error) throw error;
      return (
        (data as ProfileRow) ?? {
          id: userId!,
          display_name: null,
          preferred_locale: 'ar',
          a11y_prefs: null,
          avatar_url: null,
          trend_line_enabled: false,
          phone_e164: null,
        }
      );
    },
  });

  return (
    <FieldScreen>
      <SubHeader title={t('settings.title')} />
      <ScrollView contentContainerStyle={styles.scrollBody}>
        {profile.isLoading || !profile.data ? (
          <Card>
            <Text style={styles.body}>{t('common.loading')}</Text>
          </Card>
        ) : (
          <KeyboardAvoidingView
            style={{ gap: space.l }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <ProfileSection profile={profile.data} email={userEmail ?? null} />
            {/* Language switching is disabled while the UI is pinned to the
                English design; see LOCALE_PINNED in lib/i18n.ts. */}
            {!LOCALE_PINNED ? (
              <LocaleSection initial={profile.data.preferred_locale ?? 'en'} />
            ) : null}
            <A11ySection initial={readPrefs(profile.data.a11y_prefs)} />
            {isElder ? <TrendLineSection initial={profile.data.trend_line_enabled} /> : null}
            {isElder ? <MoodNoticeSection /> : null}
            {isElder ? <RafiqChatSection /> : <RafiqFamilySection />}
            {isElder ? (
              <Button label={t('more.health')} variant="secondary" onPress={() => router.push('/health-history')} />
            ) : null}
            {!isDoctor && !SHOW_OLD_MORE_ROWS ? <MorePagesSection elder={isElder} /> : null}
            {isElder ? <SosLocationSection /> : null}
            {isElder ? <HealthConnectSection /> : null}
            {isElder ? <BandSection /> : null}
            {isDoctor ? <DirectorySection /> : null}
            {/* The caregiver pays, never the elder (Adam, 14 Dec 2026). */}
            {!isElder ? (
              <Button
                label="Subscription & plans"
                variant="secondary"
                onPress={() => router.push('/plans')}
              />
            ) : null}
            <PasswordSection email={userEmail ?? null} />
            <Button
              label={t('common.signOut')}
              variant="ghostInverse"
              onPress={() =>
                confirm({
                  title: t('settings.signOutConfirmTitle'),
                  confirmLabel: t('common.signOut'),
                  cancelLabel: t('common.back'),
                  destructive: true,
                  onConfirm: signOut,
                })
              }
            />
            <DangerZone />

            <View style={styles.legalRow}>
              <Pressable onPress={() => router.push('/legal/privacy')} hitSlop={8}>
                <Text style={styles.legalLink}>Privacy Policy</Text>
              </Pressable>
              <Text style={styles.legalDot}>·</Text>
              <Pressable onPress={() => router.push('/legal/terms')} hitSlop={8}>
                <Text style={styles.legalLink}>Terms of Service</Text>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        )}
      </ScrollView>
    </FieldScreen>
  );
}

function ProfileSection({
  profile,
  email,
}: {
  profile: ProfileRow;
  email: string | null;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(profile.display_name ?? '');
  const [phone, setPhone] = useState(profile.phone_e164 ?? '');
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setBusy(false);
      setErr(t('settings.nameRequired'));
      return;
    }
    const e164 = toE164(phone);
    if (e164 === undefined) {
      setBusy(false);
      setErr(t('settings.phoneBad'));
      return;
    }
    const { error } = await supabase
      .from('profiles')
      .update({ display_name: trimmed, ...(e164 !== profile.phone_e164 ? { phone_e164: e164 } : {}) })
      .eq('id', profile.id);
    setBusy(false);
    if (error) {
      setErr(error.code === '23505' ? t('settings.phoneTaken') : error.message);
      return;
    }
    setPhone(e164 ?? '');
    qc.invalidateQueries({ queryKey: ['profile-self', profile.id] });
    setMsg(t('settings.saved'));
  };

  const changePhoto = async () => {
    setErr(null);
    setMsg(null);
    const [asset] = await pickImages();
    if (!asset) return;

    setPhotoBusy(true);
    try {
      const ext = (asset.fileName?.split('.').pop() ?? 'jpg').toLowerCase();
      const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(ext)
        ? ext
        : 'jpg';
      // Path policy: split_part(name, '/', 1) must equal auth.uid().
      // Append a timestamp so the URL changes and CDN/browser caches bust.
      const path = `${profile.id}/avatar-${Date.now()}.${safeExt}`;

      const bytes = await readFileBytes(asset.uri);
      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(path, bytes, {
          contentType: asset.mimeType ?? `image/${safeExt}`,
          upsert: true,
        });
      if (upErr) throw upErr;

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
      const url = pub?.publicUrl;
      if (!url) throw new Error('public url missing');

      const { error: profErr } = await supabase
        .from('profiles')
        .update({ avatar_url: url })
        .eq('id', profile.id);
      if (profErr) throw profErr;

      qc.invalidateQueries({ queryKey: ['profile-self', profile.id] });
      setMsg(t('settings.saved'));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = async () => {
    setErr(null);
    setMsg(null);
    setPhotoBusy(true);
    try {
      const { error: profErr } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', profile.id);
      if (profErr) throw profErr;
      qc.invalidateQueries({ queryKey: ['profile-self', profile.id] });
      setMsg(t('settings.saved'));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <Card>
      <View style={styles.avatarRow}>
        <Avatar
          url={profile.avatar_url}
          displayName={profile.display_name ?? email}
          size={72}
        />
        <View style={styles.avatarActions}>
          <Button
            label={profile.avatar_url ? t('settings.changePhoto') : t('settings.addPhoto')}
            variant="secondary"
            onPress={changePhoto}
            loading={photoBusy}
          />
          {profile.avatar_url ? (
            <Button
              label={t('settings.removePhoto')}
              variant="ghost"
              onPress={removePhoto}
            />
          ) : null}
        </View>
      </View>
      <Text style={styles.sectionTitle}>{t('settings.profile')}</Text>
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>{t('settings.email')}</Text>
        <Text style={styles.readonly}>{email ?? '—'}</Text>
      </View>
      <Field
        label={t('settings.displayName')}
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
      />
      <Field
        label={t('settings.phone')}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        placeholder="+201001234567"
        maxLength={24}
      />
      <Text style={styles.body}>{t('settings.phoneHelp')}</Text>
      {err ? <Text style={styles.error}>{err}</Text> : null}
      {msg ? <Text style={styles.success}>{msg}</Text> : null}
      <Button label={t('common.save')} onPress={save} loading={busy} />
    </Card>
  );
}

function LocaleSection({ initial }: { initial: string }) {
  const [active, setActive] = useState<Locale>(initial.startsWith('en') ? 'en' : 'ar');
  const userId = useAuthStore((s) => s.user?.id);
  const [busy, setBusy] = useState(false);

  // Keep i18n locale in sync while the user toggles. Persisting to profile
  // happens on Save so we don't write on every tap.
  useEffect(() => {
    if (getLocale() !== active) setLocale(active);
  }, [active]);

  const save = async () => {
    if (!userId) return;
    setBusy(true);
    await supabase
      .from('profiles')
      .update({ preferred_locale: active })
      .eq('id', userId);
    setBusy(false);
    Alert.alert(t('settings.localeSavedTitle'), t('settings.localeSavedBody'));
  };

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.language')}</Text>
      <View style={styles.row}>
        <Pressable
          style={[styles.toggle, active === 'ar' && styles.toggleActive]}
          onPress={() => setActive('ar')}
        >
          <Text style={[styles.toggleText, active === 'ar' && styles.toggleTextActive]}>
            عربي
          </Text>
        </Pressable>
        <Pressable
          style={[styles.toggle, active === 'en' && styles.toggleActive]}
          onPress={() => setActive('en')}
        >
          <Text style={[styles.toggleText, active === 'en' && styles.toggleTextActive]}>
            English
          </Text>
        </Pressable>
      </View>
      <Button label={t('common.save')} onPress={save} loading={busy} />
    </Card>
  );
}

/** Pages whose only other way in is the hidden card on Profile (lib/hiddenUi). */
function MorePagesSection({ elder }: { elder: boolean }) {
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);
  const manages = useQuery({
    queryKey: ['medicine_elders', userId, false],
    enabled: !!userId && !elder,
    queryFn: () => elderIdsIManage(userId!, false),
  });
  type Page = { icon: React.ComponentProps<typeof Feather>['name']; label: string; to: string };
  const pages: Page[] = elder
    ? [{ icon: 'clock', label: 'more.reminders', to: '/(elder)/reminders' }, { icon: 'file-text', label: 'more.medications', to: '/(elder)/prescriptions' },
       { icon: 'heart', label: 'more.addReading', to: '/(elder)/vitals' }]
    : [...((manages.data ?? []).length ? [{ icon: 'plus-circle', label: 'more.medicines', to: '/medicines' } as Page] : []),
       { icon: 'clipboard', label: 'more.visits', to: '/(family)/visits' }];
  pages.push({ icon: 'log-in', label: 'more.beInvited', to: '/link/join' });
  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.morePages')}</Text>
      {pages.map((p) => (
        <DetailRow key={p.to} icon={<Feather name={p.icon} size={20} color={colors.navyInk} />} title={t(p.label)} onPress={() => router.push(p.to)} />
      ))}
    </Card>
  );
}

function A11ySection({ initial }: { initial: A11yPrefs }) {
  const userId = useAuthStore((s) => s.user?.id);
  // What is saved now (the store once it has this person, else the profile row), plus only
  // what is touched here: an older copy must never be written back over a newer choice.
  const stored = useA11y((s) => (s.userId === userId ? s.prefs : null)) ?? initial;
  const [draft, setDraft] = useState<Partial<A11yPrefs>>({});
  const { text_scale: textScale, voice_first: voiceFirst, high_contrast: highContrast } = { ...stored, ...draft };
  const setTextScale = (text_scale: number) => setDraft((d) => ({ ...d, text_scale }));
  const setVoiceFirst = (voice_first: boolean) => setDraft((d) => ({ ...d, voice_first }));
  const setHighContrast = (high_contrast: boolean) => setDraft((d) => ({ ...d, high_contrast }));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!userId) return;
    setBusy(true);
    // Merged over what is stored: Language and accessibility keeps more keys in there.
    const ok = await saveA11y(userId, draft).catch(() => false);
    setBusy(false);
    if (ok) setDraft({});
    Alert.alert(t(ok ? 'settings.saved' : 'la.saveFailed'));
  };

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.accessibility')}</Text>

      <Text style={styles.fieldLabel}>{t('settings.textScale')}</Text>
      <View style={styles.row}>
        {[1, 1.15, 1.25, 1.3, 1.5].map((v) => (
          <Pressable
            key={v}
            style={[styles.toggle, textScale === v && styles.toggleActive]}
            onPress={() => setTextScale(v)}
          >
            <Text
              style={[styles.toggleText, textScale === v && styles.toggleTextActive]}
            >
              {Math.round(v * 100)}%
            </Text>
          </Pressable>
        ))}
      </View>

      <SwitchRow
        label={t('settings.voiceFirst')}
        value={voiceFirst}
        onValueChange={setVoiceFirst}
      />
      <SwitchRow
        label={t('settings.highContrast')}
        value={highContrast}
        onValueChange={setHighContrast}
      />

      <Button label={t('common.save')} onPress={save} loading={busy} />
    </Card>
  );
}

function PasswordSection({ email }: { email: string | null }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setMsg(null);
    if (!email) {
      setErr(t('auth.error.unknown'));
      return;
    }
    if (next.length < 8) {
      setErr(t('auth.callback.passwordTooShort'));
      return;
    }
    if (next !== confirm) {
      setErr(t('auth.callback.passwordMismatch'));
      return;
    }
    setBusy(true);
    // Re-auth check: confirm the current password before flipping.
    const { error: reAuthErr } = await supabase.auth.signInWithPassword({
      email,
      password: current,
    });
    if (reAuthErr) {
      setBusy(false);
      setErr(t('settings.currentPasswordWrong'));
      return;
    }
    const { error: updateErr } = await supabase.auth.updateUser({ password: next });
    setBusy(false);
    if (updateErr) {
      setErr(t(authErrorKey(updateErr)));
      return;
    }
    setCurrent('');
    setNext('');
    setConfirm('');
    setMsg(t('settings.passwordChanged'));
  };

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.password')}</Text>
      <Field
        label={t('settings.currentPassword')}
        value={current}
        onChangeText={setCurrent}
        secureTextEntry
        autoComplete="current-password"
      />
      <Field
        label={t('settings.newPassword')}
        value={next}
        onChangeText={setNext}
        secureTextEntry
        autoComplete="new-password"
      />
      <Field
        label={t('auth.callback.confirmPassword')}
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        autoComplete="new-password"
      />
      {err ? <Text style={styles.error}>{err}</Text> : null}
      {msg ? <Text style={styles.success}>{msg}</Text> : null}
      <Button
        label={t('settings.changePassword')}
        onPress={submit}
        loading={busy}
        disabled={!current || !next || !confirm}
      />
    </Card>
  );
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, ...inputProps } = props;
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...inputProps}
        style={styles.input}
        placeholderTextColor={colors.textSecondary}
        textAlign="left"
      />
    </View>
  );
}

// Doctor only (step36b): "List me in the Salem doctor directory" — off until the doctor turns
// it on — plus the specialty and clinic address the directory shows. Until step36b is on the
// server the section says so instead of failing.
type DirectoryFields = { specialty: string | null; clinic_address: string | null; directory_listed: boolean; qualifications: string | null; subscription_price_egp: number | null };
function DirectorySection() {
  const userId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const row = useQuery({
    queryKey: ['profile-directory', userId],
    enabled: !!userId,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles')
        .select('specialty, clinic_address, directory_listed, qualifications, subscription_price_egp').eq('id', userId!).maybeSingle();
      if (error) throw error;
      return (data ?? { specialty: null, clinic_address: null, directory_listed: false, qualifications: null, subscription_price_egp: null }) as DirectoryFields;
    },
  });
  const [listed, setListed] = useState<boolean | null>(null);
  const [specialty, setSpecialty] = useState<string | null>(null);
  const [clinic, setClinic] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const on = listed ?? row.data?.directory_listed ?? false;
  const sp = specialty ?? row.data?.specialty ?? '';
  const cl = clinic ?? row.data?.clinic_address ?? '';

  // The doctor's own monthly price, by their degree and career; families see it + 15 %.
  const [quals, setQuals] = useState<string | null>(null);
  const [priceText, setPriceText] = useState<string | null>(null);
  const qu = quals ?? row.data?.qualifications ?? '';
  const pr = priceText ?? (row.data?.subscription_price_egp ? String(row.data.subscription_price_egp) : '');
  const price = parsePrice(pr);

  const save = async (patch: Partial<DirectoryFields>) => {
    if (!userId) return;
    setState('saving');
    const { error } = await supabase.from('profiles').update(patch).eq('id', userId);
    if (error) {
      if ('directory_listed' in patch) setListed(!patch.directory_listed);
      setState('error');
      return;
    }
    setState('saved');
    qc.invalidateQueries({ queryKey: ['profile-directory', userId] });
  };

  if (row.isError) {
    return (
      <Card>
        <Text style={styles.sectionTitle}>{t('dd.settings.title')}</Text>
        <Text style={styles.body}>{t('dd.settings.notYet')}</Text>
      </Card>
    );
  }
  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('dd.settings.title')}</Text>
      <SwitchRow label={t('dd.settings.listMe')} value={on} onValueChange={(v) => { setListed(v); void save({ directory_listed: v }); }} />
      <Text style={styles.body}>{t('dd.settings.listMeSub')}</Text>
      <Field label={t('dd.settings.specialty')} value={sp} onChangeText={(v) => { setSpecialty(v); setState('idle'); }} maxLength={80} />
      <Field label={t('dd.settings.clinic')} value={cl} onChangeText={(v) => { setClinic(v); setState('idle'); }} maxLength={200} multiline />
      <Field label={t('dd.settings.qualifications')} value={qu} onChangeText={(v) => { setQuals(v); setState('idle'); }} maxLength={200} multiline />
      <Field label={t('dd.settings.price')} value={pr} onChangeText={(v) => { setPriceText(v); setState('idle'); }} maxLength={7} keyboardType="number-pad" />
      <Text style={styles.body}>{price === 'bad' ? tf('dd.settings.priceBad', { min: PRICE_MIN, max: PRICE_MAX }) : price ? tf('dd.settings.priceFamily', { n: familyPrice(price) }) : t('dd.settings.priceSub')}</Text>
      <Button label={state === 'saved' ? t('dd.settings.saved') : t('dd.settings.save')} variant="secondary" disabled={state === 'saving' || price === 'bad'}
        onPress={() => price !== 'bad' && void save({ specialty: sp.trim() || null, clinic_address: cl.trim() || null, qualifications: qu.trim() || null, subscription_price_egp: price })} />
      {state === 'error' ? <Text style={styles.body}>{t('dd.settings.notYet')}</Text> : null}
    </Card>
  );
}

// Elder only. Off by default: when on, Home shows one gentle line while a
// Trend Watch finding is open — no numbers, no charts.
function TrendLineSection({ initial }: { initial: boolean }) {
  const userId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const [on, setOn] = useState(initial);

  const toggle = async (next: boolean) => {
    if (!userId) return;
    setOn(next);
    const { error } = await supabase.from('profiles').update({ trend_line_enabled: next }).eq('id', userId);
    if (error) {
      setOn(!next);
      return;
    }
    qc.invalidateQueries({ queryKey: ['profile-self', userId] });
    qc.invalidateQueries({ queryKey: ['elder-trend-line', userId] });
  };

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('trends.title')}</Text>
      <SwitchRow label={t('trends.elderToggle')} value={on} onValueChange={toggle} />
      <Text style={styles.body}>{t('trends.elderToggle.help')}</Text>
    </Card>
  );
}

// Elder only. On by default: answering "Not good" to Rafiq's mood question sends
// the family one push that day (step32j); off, the mood is saved but no push goes.
function MoodNoticeSection() {
  const userId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const current = useMoodNotice(userId);
  const [on, setOn] = useState<boolean | null>(null);
  const value = on ?? current.data ?? true;

  const toggle = async (next: boolean) => {
    if (!userId) return;
    setOn(next);
    try {
      await setMoodNotice(userId, next);
      qc.setQueryData(moodNoticeKey(userId), next);
    } catch {
      setOn(!next);
    }
  };

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.moodNotice.title')}</Text>
      <SwitchRow label={t('settings.moodNotice')} value={value} onValueChange={toggle} />
      <Text style={styles.body}>{t('settings.moodNotice.help')}</Text>
    </Card>
  );
}

// Elder only. Pairing needs Bluetooth, which only the phone app will have
// (docs/MOBILE_MIGRATION.md §4); here the elder sees the band and can forget it.
function BandSection() {
  const userId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const status = useBandStatus(userId);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paired = status.data?.paired === true;

  const forget = () =>
    confirm({
      title: t('band.forgetConfirmTitle'),
      message: t('band.forgetConfirmBody'),
      confirmLabel: t('band.forget'),
      cancelLabel: t('common.back'),
      destructive: true,
      onConfirm: async () => {
        setBusy(true);
        const { error } = await supabase.rpc('forget_band', {});
        setBusy(false);
        setMsg(error ? error.message : t('band.forgotten'));
        qc.invalidateQueries({ queryKey: ['band_status', userId] });
      },
    });

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('band.title')}</Text>
      {userId && paired ? <BandStatusCard elderId={userId} self /> : null}
      {Platform.OS === 'android' ? <BleBandSection /> : <Text style={styles.body}>{t('band.pairOnPhone')}</Text>}
      {paired ? (
        <Button label={t('band.forget')} variant="secondary" onPress={forget} loading={busy} />
      ) : null}
      {msg ? <Text style={styles.body}>{msg}</Text> : null}
    </Card>
  );
}

// Rafiq chat (step34): only for elders whose account may use it. Off → everything off
// at once (chat + both sharing switches). The consent itself is Rafiq's message in the
// chat (step34e, founder 2026-12-07): On opens the chat, where Rafiq asks again (never a
// silent yes).
function RafiqChatSection() {
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const llm = useRafiqLlm(userId, true);
  const [busy, setBusy] = useState(false);
  const d = llm.data;
  if (!d?.available || !userId) return null;

  const save = async (o: { chat: boolean; mood: boolean; images: boolean }) => {
    setBusy(true);
    try {
      await saveRafiqConsent(userId, o);
      await qc.invalidateQueries({ queryKey: rafiqLlmKey(userId) });
    } catch { /* the switch shows the stored value again */ } finally { setBusy(false); }
  };

  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.rafiqChat.title')}</Text>
      <SwitchRow label={t('settings.rafiqChat.toggle')} value={d.enabled}
        onValueChange={(v) => {
          if (busy) return;
          if (!v) { void save({ chat: false, mood: false, images: false }); return; }
          void AsyncStorage.removeItem(consentLaterKey(userId)).catch(() => undefined).then(() => router.push('/rafiq-chat'));
        }} />
      {d.enabled ? (
        <>
          <SwitchRow label={t('settings.rafiqChat.mood')} value={d.moodShared}
            onValueChange={(v) => { if (!busy) void save({ chat: true, mood: v, images: d.imagesShared }); }} />
          <SwitchRow label={t('settings.rafiqChat.images')} value={d.imagesShared}
            onValueChange={(v) => { if (!busy) void save({ chat: true, mood: d.moodShared, images: v }); }} />
        </>
      ) : null}
      <Text style={styles.body}>{t('settings.rafiqChat.help')}</Text>
    </Card>
  );
}

/** Caregivers (step34d): their own yes to the model chat. Shown once they have said yes
 *  (the consent screen asks first, from the Rafiq chat); turning it on again here is the
 *  same yes they already gave on that screen. */
function RafiqFamilySection() {
  const userId = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => bucketForRole(s.role));
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const st = useQuery({
    queryKey: ['rafiq_family_consent', userId],
    enabled: !!userId && role === 'family',
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('rafiq_family_chat_enabled, rafiq_family_consent_at').eq('id', userId!).maybeSingle();
      if (error) return null;                       // step34d not applied yet
      return data as { rafiq_family_chat_enabled: boolean; rafiq_family_consent_at: string | null } | null;
    },
  });
  if (!st.data?.rafiq_family_consent_at) return null;
  const set = async (on: boolean) => {
    setBusy(true);
    try {
      await saveRafiqFamilyConsent(on);
      await Promise.all([qc.invalidateQueries({ queryKey: ['rafiq_family_consent', userId] }), qc.invalidateQueries({ queryKey: ['rafiq_family_llm'] })]);
    } catch { /* the switch shows the stored value again */ } finally { setBusy(false); }
  };
  return (
    <Card>
      <Text style={styles.sectionTitle}>{t('settings.rafiqFamily.title')}</Text>
      <SwitchRow label={t('settings.rafiqFamily.toggle')} value={st.data.rafiq_family_chat_enabled}
        onValueChange={(v) => { if (!busy) void set(v); }} />
      <Text style={styles.body}>{t('settings.rafiqFamily.help')}</Text>
    </Card>
  );
}

function SwitchRow({
  label,
  value,
  onValueChange,
}: {
  label: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.switchLabel}>{label}</Text>
      <Switch value={value} onValueChange={onValueChange} />
    </View>
  );
}

// Danger zone: export your data + delete your account. Deletion is a 30-day
// grace request (cancelable). If a deletion is already pending, the section
// flips to a warning banner with a "keep my account" cancel button.
function DangerZone() {
  const [pending, setPending] = useState<DeletionRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        setPending(await fetchDeletionStatus());
      } catch {
        /* non-fatal */
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const onExport = async () => {
    setErr(null);
    setMsg(null);
    setExporting(true);
    try {
      await downloadAccountData();
      setMsg(t('settings.danger.exportDone'));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  const onDelete = () => {
    confirm({
      title: t('settings.danger.deleteConfirmTitle'),
      message: t('settings.danger.deleteConfirmBody'),
      confirmLabel: t('settings.danger.deleteConfirmCta'),
      cancelLabel: t('common.back'),
      destructive: true,
      onConfirm: () => {
        // Second confirmation — deletion is irreversible after the grace window.
        confirm({
          title: t('settings.danger.deleteConfirm2Title'),
          message: t('settings.danger.deleteConfirm2Body'),
          confirmLabel: t('settings.danger.deleteConfirmCta'),
          cancelLabel: t('common.back'),
          destructive: true,
          onConfirm: async () => {
            setBusy(true);
            setErr(null);
            try {
              const req = await requestAccountDeletion();
              setPending(req);
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          },
        });
      },
    });
  };

  const onCancel = async () => {
    setBusy(true);
    setErr(null);
    try {
      await cancelAccountDeletion();
      setPending(null);
      setMsg(t('settings.danger.cancelDone'));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;

  return (
    <Card style={styles.dangerCard}>
      <Text style={styles.dangerTitle}>{t('settings.danger.title')}</Text>

      <Button
        label={exporting ? t('settings.danger.exporting') : t('settings.danger.export')}
        variant="secondary"
        onPress={onExport}
        loading={exporting}
      />

      {pending ? (
        <View style={styles.deletionBanner}>
          <Text style={styles.deletionText}>
            {t('settings.danger.pendingBanner').replace(
              '{date}',
              formatDate(pending.scheduled_for),
            )}
          </Text>
          <Button
            label={t('settings.danger.keepAccount')}
            onPress={onCancel}
            loading={busy}
          />
        </View>
      ) : (
        <Button
          label={t('settings.danger.delete')}
          variant="danger"
          onPress={onDelete}
          loading={busy}
        />
      )}

      {err ? <Text style={styles.dangerErr}>{err}</Text> : null}
      {msg ? <Text style={styles.dangerOk}>{msg}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  scrollBody: { paddingHorizontal: space.m, paddingBottom: space.xxl, gap: space.l },
  sectionTitle: { ...type.subtitle, color: colors.textPrimary, textAlign: 'left', marginBottom: space.m },
  field: { gap: space.s, marginBottom: space.m },
  fieldLabel: { ...type.caption, color: colors.textSecondary, textAlign: 'left' },
  readonly: { ...type.body, color: colors.textPrimary, textAlign: 'left', opacity: 0.7 },
  input: {
    minHeight: touch.elderMin,
    backgroundColor: colors.cream,
    borderRadius: radius.xl,
    paddingHorizontal: space.l,
    ...type.body,
    color: colors.textPrimary,
  },
  body: { ...type.body, color: colors.textSecondary, textAlign: 'left' },
  error: { ...type.body, color: colors.alertCritical, textAlign: 'left' },
  success: { ...type.body, color: colors.primary, textAlign: 'left' },
  row: { flexDirection: 'row', gap: space.s, marginBottom: space.m, flexWrap: 'wrap' },
  toggle: {
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    borderRadius: radius.xl,
    backgroundColor: colors.cream,
    minHeight: touch.elderMin,
    minWidth: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleActive: { backgroundColor: colors.primary },
  toggleText: { ...type.body, color: colors.textPrimary },
  toggleTextActive: { color: colors.textInverse },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.m,
  },
  switchLabel: { ...type.body, color: colors.textPrimary },
  dangerCard: { gap: space.m, borderWidth: 1, borderColor: colors.alertCritical },
  dangerTitle: { ...type.subtitle, color: colors.alertCritical, textAlign: 'left' },
  deletionBanner: {
    gap: space.m,
    backgroundColor: colors.cream,
    padding: space.m,
    borderRadius: radius.m,
  },
  deletionText: { ...type.body, color: colors.textPrimary, textAlign: 'left' },
  dangerErr: { ...type.body, color: colors.alertCritical, textAlign: 'left' },
  dangerOk: { ...type.body, color: colors.primary, textAlign: 'left' },
  legalRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: space.s,
    paddingVertical: space.l,
  },
  legalLink: { ...type.caption, color: colors.textInverse },
  legalDot: { ...type.caption, color: colors.onPrimaryMuted },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.l,
    marginBottom: space.l,
  },
  avatarActions: { flex: 1, gap: space.s },
});
