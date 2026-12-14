// Notifications — opened from the bell in the brand header.
//
// Laid out to the Figma "Notifications" frame (Dec 2026): indigo field, round
// white back button, centred 24 px title, one card per notification with its
// title, "time · text" line and a full-width button. Critical ones (SOS, help
// requests) use the frame's rose card with the dark-red button.
//
// Lists everything recent_notifications() returns for the signed-in user and
// opens the existing detail sheet (mark-read / acknowledge) on tap.
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@react-native-vector-icons/feather';
import { useQuery } from '@tanstack/react-query';
import { safeBack } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { NotificationDetail, type NotificationRow } from '@/components/NotificationDetail';
import { colors, fontFor, radius, shadow, space } from '@/theme/tokens';
import { formatWhen, t } from '@/lib/i18n';
import { useRouter } from '@/navigation/router';

// Medicine reminders open the medication checklist, as in the frame. Only the elder's own
// medicine pushes ("Rafiq · Medicine" / «رفيق · الدواء») and the missed-dose push (sent only
// to the primary caretaker): both may open Medicines. Meal reminders share the 'reminder'
// kind and stay on the detail sheet.
const isMedicine = (n: Pick<NotificationRow, 'source_kind' | 'title_ar'>) =>
  n.source_kind === 'reminder_missed'
  || (n.source_kind === 'reminder' && /medicine|medication|الدواء/i.test(n.title_ar ?? ''));

export default function Notifications() {
  const router = useRouter();
  const [active, setActive] = useState<NotificationRow | null>(null);

  const feed = useQuery({
    queryKey: ['recent_notifications'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('recent_notifications', { p_limit: 100 });
      if (error) throw error;
      return (data ?? []) as NotificationRow[];
    },
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.nav}>
        <Pressable onPress={safeBack} style={styles.back} hitSlop={8} accessibilityLabel={t('common.back')}>
          <Feather name="arrow-left" size={24} color={colors.inkDeep} />
        </Pressable>
        <Text style={styles.navTitle} accessibilityRole="header">{t('more.notifications')}</Text>
        <View style={styles.navSpacer} />
      </View>

      <FlatList
        data={feed.data ?? []}
        keyExtractor={(n) => n.id}
        contentContainerStyle={styles.list}
        refreshing={feed.isFetching}
        onRefresh={() => feed.refetch()}
        renderItem={({ item }) => {
          const critical = item.severity === 'critical';
          const med = !critical && isMedicine(item);
          return (
            <View style={[styles.card, critical && styles.cardCritical]}>
              <View style={styles.titleRow}>
                <Text style={[styles.cardTitle, critical && { color: colors.danger }]} numberOfLines={2}>
                  {item.title_ar}
                </Text>
                {!item.read_at ? <View style={[styles.unread, critical && { backgroundColor: colors.danger }]} /> : null}
              </View>
              <Text style={styles.cardMeta} numberOfLines={3}>
                {formatWhen(item.sent_at)}
                {item.body_ar ? ` · ${item.body_ar}` : ''}
              </Text>
              <Pressable
                onPress={() => (med ? router.push('/medicines') : setActive(item))}
                style={({ pressed }) => [styles.button, critical && styles.buttonCritical, pressed && { opacity: 0.9 }]}
                accessibilityRole="button"
              >
                <Text style={[styles.buttonText, critical && { color: colors.textInverse }]}>
                  {critical ? t('notifications.review') : med ? t('notifications.medChecklist') : t('notifications.open')}
                </Text>
              </Pressable>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="bell" size={28} color={colors.onPrimaryMuted} />
            <Text style={styles.emptyText}>
              {feed.isLoading ? t('common.loading') : t('notifications.empty')}
            </Text>
          </View>
        }
      />

      <NotificationDetail notification={active} onClose={() => setActive(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  // Back control 37×36 at x 23, y 70 (23 below the status bar); title 24 bold, centred.
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 23,
    paddingTop: 23,
  },
  back: {
    width: 37, height: 36, borderRadius: 12,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center',
    ...shadow.back,
  },
  navTitle: { fontFamily: fontFor(700), fontSize: 24, lineHeight: 31, color: colors.textInverse, flex: 1, textAlign: 'center' },
  navSpacer: { width: 37, height: 36 },

  // Cards 353 wide (23 px side margins), 16 padding, 8 gap; first at y 160, 38 px apart.
  list: { paddingLeft: 23, paddingRight: 17, paddingTop: 54, paddingBottom: space.xl, gap: 38, flexGrow: 1 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.notice,
    padding: space.m,
    gap: space.s,
  },
  cardCritical: { backgroundColor: colors.dangerSoft },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  cardTitle: { flex: 1, fontFamily: fontFor(700), fontSize: 18, lineHeight: 23, color: colors.navyInk },
  cardMeta: { fontFamily: fontFor(400), fontSize: 14, lineHeight: 18, color: colors.slateInk },
  unread: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  button: {
    minHeight: 48,
    borderRadius: radius.noticeButton,
    backgroundColor: colors.periwinkle,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.s,
    paddingVertical: 10,
  },
  buttonCritical: { backgroundColor: colors.danger },
  buttonText: { fontFamily: fontFor(600), fontSize: 14, lineHeight: 18, color: colors.navyInk, textAlign: 'center' },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.s },
  emptyText: { fontFamily: fontFor(400), fontSize: 15, color: colors.onPrimaryMuted },
});
