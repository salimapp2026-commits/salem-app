// Health history (step35a, founder 2026-12-08). Conditions from a fixed list, anything else
// and allergies in the person's own words, weight and height. Rafiq uses it for food advice
// and a simple diet plan. Asked once right after an elder chooses their role (?onboarding=1,
// with "Later"), and from Settings / More afterwards. The elder edits their own; a primary
// caretaker edits the elders they look after. Everyone else is told who can.
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FieldCard, FieldEmpty, FieldScreen, SubHeader } from '@/components/dashboard';
import { Button } from '@/components/Button';
import { supabase } from '@/lib/supabase';
import { isolate, t } from '@/lib/i18n';
import { elderIdsIManage } from '@/lib/medicines';
import { CONDITIONS, type Condition, EMPTY, type HealthProfile, loadHealth, markHealthAsked, saveHealth } from '@/lib/healthProfile';
import { useLocalSearchParams, useRouter } from '@/navigation/router';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { colors, radius, space, touch, type } from '@/theme/tokens';

type Circle = { circle_id: string; elder_id: string; elder_name: string | null; is_elder: boolean };

export default function HealthHistory() {
  const router = useRouter();
  const qc = useQueryClient();
  const { onboarding } = useLocalSearchParams<{ onboarding?: string }>();
  const first = onboarding === '1';
  const me = useAuthStore((s) => s.user?.id);
  const isElder = bucketForRole(useAuthStore((s) => s.role)) === 'elder';

  const mine = useQuery({ queryKey: ['medicine_elders', me, isElder], enabled: !!me, queryFn: () => elderIdsIManage(me!, isElder) });
  const circles = useQuery<Circle[]>({
    queryKey: ['my_circles'],
    enabled: !isElder,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_circles');
      if (error) throw error;
      return (data ?? []) as Circle[];
    },
  });
  const elders = useMemo(() => (mine.data ?? []).map((id) => ({
    id, name: (circles.data ?? []).find((c) => c.elder_id === id)?.elder_name ?? '',
  })), [mine.data, circles.data]);
  const [picked, setPicked] = useState<string | undefined>();
  const elderId = picked ?? elders[0]?.id;

  const stored = useQuery({ queryKey: ['health_profile', elderId], enabled: !!elderId, queryFn: () => loadHealth(elderId!) });
  const [h, setH] = useState<HealthProfile>(EMPTY);
  // A new elder picked: start from empty until their own history arrives (never save one
  // elder's form over another's, and never save before the stored one has loaded).
  useEffect(() => { setH(EMPTY); }, [elderId]);
  useEffect(() => { if (stored.data) setH(stored.data); }, [stored.data]);
  const loaded = stored.isSuccess && !stored.isFetching;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const toggle = (c: Condition) => {
    setSaved(false);
    setH((cur) => ({ ...cur, conditions: cur.conditions.includes(c) ? cur.conditions.filter((x) => x !== c) : [...cur.conditions, c] }));
  };
  const set = (k: 'other' | 'allergies' | 'weight' | 'height') => (v: string) => { setSaved(false); setH((cur) => ({ ...cur, [k]: v })); };

  const done = async () => {
    // Asked once. Not awaited: offline, the metadata write may hang; the in-memory flag already
    // lets the gate through, and a failed write only means it is asked again on a later start.
    void markHealthAsked().catch(() => undefined);
    router.replace('/');
  };
  const save = async () => {
    if (!elderId || !loaded) return;
    setError(null);
    setBusy(true);
    try {
      await saveHealth(elderId, h);
      void qc.invalidateQueries({ queryKey: ['health_profile', elderId] });
      setSaved(true);
      if (first) await done();
    } catch (e) {
      setError(e instanceof Error && e.message === 'bad_number' ? t('health.badNumber') : t('health.failed'));
    } finally {
      setBusy(false);
    }
  };

  if (!me || mine.isLoading) {
    return (
      <FieldScreen>
        <SubHeader title={t('health.title')} />
        <FieldEmpty text={t('common.loading')} />
      </FieldScreen>
    );
  }
  if (!elderId) {
    return (
      <FieldScreen>
        <SubHeader title={t('health.title')} />
        <FieldEmpty text={t('health.notAllowed')} />
      </FieldScreen>
    );
  }

  return (
    <FieldScreen>
      <SubHeader title={t('health.title')} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>{t(isElder ? 'health.intro' : 'health.introFamily')}</Text>
        {elders.length > 1 ? (
          <View style={styles.row}>
            {elders.map((e) => (
              <Pressable key={e.id} onPress={() => setPicked(e.id)} style={[styles.chip, e.id === elderId && styles.chipOn]} accessibilityRole="button">
                <Text style={[styles.chipText, e.id === elderId && styles.chipTextOn]}>{isolate(e.name || '—')}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <FieldCard style={styles.form}>
          <Text style={styles.formTitle}>{t('health.conditions')}</Text>
          <View style={styles.row}>
            {CONDITIONS.map((c) => {
              const on = h.conditions.includes(c);
              return (
                <Pressable key={c} onPress={() => toggle(c)} style={[styles.chip, on && styles.chipOn]}
                  accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{on ? '✓ ' : ''}{t(`health.c.${c}`)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.label}>{t('health.other')}</Text>
          <TextInput value={h.other} onChangeText={set('other')} placeholder={t('health.otherPh')} maxLength={300} multiline
            style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />
          <Text style={styles.label}>{t('health.allergies')}</Text>
          <TextInput value={h.allergies} onChangeText={set('allergies')} placeholder={t('health.allergiesPh')} maxLength={300} multiline
            style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />
          <View style={styles.pair}>
            <View style={styles.half}>
              <Text style={styles.label}>{t('health.weight')}</Text>
              <TextInput value={h.weight} onChangeText={set('weight')} placeholder="75" keyboardType="decimal-pad" maxLength={5}
                style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />
            </View>
            <View style={styles.half}>
              <Text style={styles.label}>{t('health.height')}</Text>
              <TextInput value={h.height} onChangeText={set('height')} placeholder="165" keyboardType="decimal-pad" maxLength={5}
                style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />
            </View>
          </View>

          {stored.isError ? <Text style={styles.error}>{t('health.loadFailed')}</Text> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {saved && !first ? <Text style={styles.saved}>{t('health.saved')}</Text> : null}
          <Button label={t('health.save')} onPress={save} loading={busy} disabled={!loaded} />
          {first ? (
            <Pressable onPress={() => void done()} style={styles.skip} accessibilityRole="button">
              <Text style={styles.skipText}>{t('health.skip')}</Text>
            </Pressable>
          ) : null}
          <Text style={styles.hint}>{t('health.hint')}</Text>
        </FieldCard>
      </ScrollView>
    </FieldScreen>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.m, paddingBottom: space.xxl, gap: space.m },
  intro: { ...type.body, color: colors.textPrimary, textAlign: 'left' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  chip: {
    minHeight: 44, paddingHorizontal: space.m, borderRadius: radius.xl, justifyContent: 'center',
    backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.primary,
  },
  chipOn: { backgroundColor: colors.primary },
  chipText: { ...type.body, color: colors.primary },
  chipTextOn: { color: colors.textInverse },
  form: { gap: space.s },
  formTitle: { ...type.cardTitle, color: colors.textPrimary, textAlign: 'left' },
  label: { ...type.caption, color: colors.textSecondary, textAlign: 'left', marginTop: space.s },
  input: {
    minHeight: touch.elderMin, backgroundColor: colors.cream, borderRadius: radius.xl,
    paddingHorizontal: space.l, paddingVertical: space.m, ...type.body, color: colors.textPrimary,
  },
  pair: { flexDirection: 'row', gap: space.s },
  half: { flex: 1 },
  error: { ...type.body, color: colors.alertCritical, textAlign: 'left' },
  saved: { ...type.body, color: colors.textPrimary, textAlign: 'left' },
  skip: { minHeight: touch.default, alignItems: 'center', justifyContent: 'center' },
  skipText: { ...type.body, color: colors.primary, textDecorationLine: 'underline' },
  hint: { ...type.caption, color: colors.textSecondary, textAlign: 'left' },
});
