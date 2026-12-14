// Today's reminders. The elder's reminder events for the next 24h, with what each one is
// (its title), and lets the elder mark each one done / skipped / snoozed via
// reminder_event_respond. Status chips are color-coded; pending due items
// show a primary "Done" button. A meal from a Rafiq food plan (step35c) shows the meal
// and "Ask Rafiq for the recipe", which opens the Rafiq chat with «وصفة <meal>».
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FieldCard, FieldEmpty, FieldScreen, SubHeader } from '@/components/dashboard';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { colors, radius, space, touch, type } from '@/theme/tokens';
import { formatTime, t } from '@/lib/i18n';
import { recipeAsk } from '@/lib/pushAction';
import { useRouter } from '@/navigation/router';

type EventStatus = 'pending' | 'done' | 'skipped' | 'snoozed' | 'missed';
type ReminderEvent = {
  id: number;
  reminder_id: string;
  elder_id: string;
  scheduled_at: string;
  status: EventStatus;
  notes: string | null;
  title: string | null;
  kind: string | null;
};

export default function Reminders() {
  const userId = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();

  const list = useQuery<ReminderEvent[]>({
    queryKey: ['upcoming_reminder_events', userId],
    enabled: !!userId,
    queryFn: async () => {
      const from = new Date(Date.now() - 15 * 60_000).toISOString();
      const to = new Date(Date.now() + 24 * 3_600_000).toISOString();
      const { data, error } = await supabase
        .from('reminder_events')
        .select('id, reminder_id, elder_id, scheduled_at, status, notes, reminders!inner(title, kind, active)')
        .eq('elder_id', userId!)
        .eq('reminders.active', true)
        .gte('scheduled_at', from)
        .lte('scheduled_at', to)
        .order('scheduled_at', { ascending: true })
        .limit(200);
      if (error) throw error;
      type Raw = Omit<ReminderEvent, 'title' | 'kind'> & { reminders: { title: string | null; kind: string | null } | null };
      return ((data ?? []) as unknown as Raw[]).map(({ reminders, ...e }) => ({ ...e, title: reminders?.title ?? null, kind: reminders?.kind ?? null }));
    },
  });

  const respond = useMutation({
    mutationFn: async (params: { id: number; status: EventStatus }) => {
      const { error } = await supabase.rpc('reminder_event_respond', {
        p_event_id: params.id,
        p_status: params.status,
        p_notes: null,
      });
      if (error) throw error;
    },
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ['upcoming_reminder_events', userId] }),
  });

  // step35c: the meals of a Rafiq plan can be stopped here (a month is 84 reminders).
  const stopMeals = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('reminders').update({ active: false }).eq('elder_id', userId!).eq('kind', 'meal').eq('active', true);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['upcoming_reminder_events', userId] }),
  });
  const hasMeals = (list.data ?? []).some((e) => e.kind === 'meal');
  const askStop = () => Alert.alert(t('rem.stopMeals'), t('rem.stopMealsBody'), [
    { text: t('rem.stopMealsNo'), style: 'cancel' },
    { text: t('rem.stopMealsYes'), style: 'destructive', onPress: () => stopMeals.mutate() },
  ]);

  return (
    <FieldScreen>
      <SubHeader title="Today’s reminders" />
      {hasMeals ? (
        <Pressable onPress={askStop} style={[styles.action, styles.actionSecondary, styles.stop]} accessibilityRole="button">
          <Text style={styles.actionSecondaryLabel}>{t('rem.stopMeals')}</Text>
        </Pressable>
      ) : null}
      <FlatList
        data={list.data ?? []}
        keyExtractor={(e) => String(e.id)}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => <Row event={item} onRespond={respond.mutate} />}
        ListEmptyComponent={
          <FieldEmpty text={list.isLoading ? t('common.loading') : 'No reminders today'} />
        }
        refreshing={list.isFetching}
        onRefresh={() => list.refetch()}
      />
    </FieldScreen>
  );
}

function slotOf(iso: string): 'rem.breakfast' | 'rem.lunch' | 'rem.dinner' {
  const h = new Date(iso).getHours();
  return h < 11 ? 'rem.breakfast' : h < 17 ? 'rem.lunch' : 'rem.dinner';
}

function Row({
  event,
  onRespond,
}: {
  event: ReminderEvent;
  onRespond: (p: { id: number; status: EventStatus }) => void;
}) {
  const router = useRouter();
  const dueNow =
    event.status === 'pending' && new Date(event.scheduled_at).getTime() <= Date.now();
  const meal = event.kind === 'meal' && event.title ? event.title : null;
  return (
    <FieldCard style={styles.row}>
      <View style={styles.rowHeader}>
        <Text style={styles.time}>{formatTime(event.scheduled_at)}</Text>
        {meal ? null : <StatusChip status={event.status} />}
      </View>
      <Text style={styles.notes}>
        {meal ? `${t(slotOf(event.scheduled_at))}: ${meal}` : (event.title ?? event.notes ?? 'Reminder')}
      </Text>
      {meal ? (
        <Pressable
          onPress={() => router.push({ pathname: '/rafiq-chat', params: { ask: recipeAsk(meal), at: String(Date.now()) } })}
          style={[styles.action, styles.actionPrimary]}
          accessibilityRole="button"
        >
          <Text style={styles.actionPrimaryLabel}>{t('rem.recipe')}</Text>
        </Pressable>
      ) : event.status === 'pending' ? (
        <View style={styles.actions}>
          <Pressable
            onPress={() => onRespond({ id: event.id, status: 'done' })}
            style={[styles.action, styles.actionPrimary]}
          >
            <Text style={styles.actionPrimaryLabel}>Done</Text>
          </Pressable>
          <Pressable
            onPress={() => onRespond({ id: event.id, status: 'skipped' })}
            style={[styles.action, styles.actionSecondary]}
          >
            <Text style={styles.actionSecondaryLabel}>Skip</Text>
          </Pressable>
          {!dueNow ? null : (
            <Pressable
              onPress={() => onRespond({ id: event.id, status: 'snoozed' })}
              style={[styles.action, styles.actionGhost]}
            >
              <Text style={styles.actionGhostLabel}>Snooze</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </FieldCard>
  );
}

function StatusChip({ status }: { status: EventStatus }) {
  const map: Record<EventStatus, { label: string; color: string; bg: string }> = {
    pending:  { label: 'Pending', color: colors.primary,       bg: colors.surfaceMuted },
    done:     { label: 'Done',    color: colors.textInverse,   bg: colors.primary },
    skipped:  { label: 'Skipped', color: colors.textSecondary, bg: colors.surfaceMuted },
    snoozed:  { label: 'Snoozed', color: colors.alertWarning,  bg: colors.surfaceMuted },
    missed:   { label: 'Missed',  color: colors.textInverse,   bg: colors.alertCritical },
  };
  const m = map[status];
  return (
    <View style={[styles.chip, { backgroundColor: m.bg }]}>
      <Text style={[styles.chipLabel, { color: m.color }]}>{m.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: space.m, paddingBottom: space.xxl, gap: space.m },
  row: { gap: space.m },
  rowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  time: { ...type.title, color: colors.textPrimary },
  chip: { paddingHorizontal: space.m, paddingVertical: space.xs, borderRadius: radius.pill },
  chipLabel: { ...type.caption, fontWeight: '700' },
  notes: { ...type.bodyLarge, color: colors.textSecondary, textAlign: 'left' },
  actions: { flexDirection: 'row', gap: space.s },
  action: {
    flex: 1,
    minHeight: touch.elderMin,
    borderRadius: radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionPrimary: { backgroundColor: colors.primary },
  actionPrimaryLabel: { ...type.subtitle, color: colors.textInverse },
  actionSecondary: { backgroundColor: colors.surfaceMuted },
  actionSecondaryLabel: { ...type.subtitle, color: colors.primary },
  actionGhost: { backgroundColor: 'transparent' },
  stop: { flex: 0, marginHorizontal: space.m, marginBottom: space.s },
  actionGhostLabel: { ...type.subtitle, color: colors.textSecondary },
});
