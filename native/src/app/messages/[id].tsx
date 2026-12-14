// Single conversation thread. Messages load oldest-first, a realtime INSERT
// subscription appends new ones live (the `messages` table is in the
// supabase_realtime publication, and RLS scopes events to participants).
// Composer inserts directly — RLS messages_insert verifies participation.
// Restored 2026-10-14 in the Figma shell (English LTR). Look from the Figma
// "Caregiver CareCircle" / Message Dr. frame (Dec 2026): who you are writing to on a
// white card, navy bubbles for mine, white for theirs, a white composer with a round
// navy send button, all on the indigo field.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { useLocalSearchParams } from '@/navigation/router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FieldScreen, RoleTabBar } from '@/components/dashboard';
import { FrameHeader } from '@/components/FrameHeader';
import { supabase } from '@/lib/supabase';
import { uniqueChannel } from '@/lib/realtime';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { useKeyboardPad } from '@/lib/keyboardPad';
import { formatClock, formatLongDate, isolate, t, tf } from '@/lib/i18n';
import { colors, fontFor, radius, space, touch } from '@/theme/tokens';
import { Feather } from '@react-native-vector-icons/feather';

/** "L" for "Dr. Laila", "M" for "Mariam"; the first letter after a title. */
function initialOf(names: string | undefined): string {
  const first = (names ?? '').split(',')[0].replace(/[\u2066-\u2069]/g, '').replace(/^(dr\.?|د\.?)\s*/i, '').trim();
  return first ? first[0].toUpperCase() : '·';
}

type Msg = {
  id: string;
  sender_id: string | null;
  body_text: string | null;
  created_at: string;
  sender?: { display_name: string | null } | null;
};

export default function MessageThread() {
  // draft: text to start with (e.g. "Ask Dr. to review" on Medicines); the user still sends it.
  const { id, draft: startDraft } = useLocalSearchParams<{ id: string; draft?: string }>();
  const me = useAuthStore((s) => s.user?.id);
  const qc = useQueryClient();
  const [draft, setDraft] = useState(typeof startDraft === 'string' ? startDraft : '');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<FlatList<Msg>>(null);

  const msgs = useQuery<Msg[]>({
    queryKey: ['thread', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('messages')
        .select('id, sender_id, body_text, created_at, sender:profiles!messages_sender_id_fkey(display_name)')
        .eq('conversation_id', id)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as unknown as Msg[];
    },
  });

  // The other people in the thread: names for the card, role and specialty for the
  // "Message Dr." title and the "Cardiology · Last active at …" line.
  const bucket = useAuthStore((s) => bucketForRole(s.role)) ?? 'family';
  type Other = { user_id: string; name: string; role: string | null; specialty: string | null };
  const people = useQuery<Other[]>({
    queryKey: ['thread-others', id],
    enabled: !!id && !!me,
    queryFn: async () => {
      const { data } = await supabase
        .from('conversation_participants')
        .select('user_id, profiles!inner(display_name, role, specialty)')
        .eq('conversation_id', id);
      return ((data ?? []) as unknown as {
        user_id: string;
        profiles: { display_name: string | null; role: string | null; specialty: string | null };
      }[])
        .filter((p) => p.user_id !== me)
        .map((p) => ({ user_id: p.user_id, name: p.profiles.display_name ?? '—', role: p.profiles.role, specialty: p.profiles.specialty }));
    },
  });
  const otherList = people.data ?? [];
  const others = { data: people.data ? (otherList.map((o) => isolate(o.name)).join(', ') || t('messages.conversation')) : undefined };
  const one = otherList.length === 1 ? otherList[0] : null;
  const isDoctor = one?.role === 'doctor';

  // Live updates: append new messages for this conversation as they arrive.
  useEffect(() => {
    if (!id) return;
    const channel = supabase
      .channel(uniqueChannel(`thread:${id}`))
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` },
        () => {
          qc.invalidateQueries({ queryKey: ['thread', id] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, qc]);

  useEffect(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, [msgs.data?.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || sending || !id || !me) return;
    setDraft('');
    setFailed(false);
    setSending(true);
    try {
      const { error } = await supabase.from('messages').insert({
        conversation_id: id,
        sender_id: me,
        kind: 'text',
        body_text: body,
      });
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['thread', id] });
      qc.invalidateQueries({ queryKey: ['conversations'] });
    } catch {
      setDraft(body); // give their text back so nothing is lost
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const data = useMemo(() => msgs.data ?? [], [msgs.data]);
  // "Last active at": the other person's latest message here (the only activity of theirs we can see).
  const lastTheirs = useMemo(() => [...data].reverse().find((m) => m.sender_id && m.sender_id !== me)?.created_at, [data, me]);
  const whoLine = [one?.specialty?.trim() || null, lastTheirs ? tf('messages.lastActive', { time: formatClock(lastTheirs) }) : null]
    .filter(Boolean).join(' · ');
  // A day divider ("October 18, 2026") before the first message of each day.
  const dayKey = (iso: string) => new Date(iso).toDateString();
  const canSend = !!draft.trim() && !sending;
  const kb = useKeyboardPad();

  return (
    <FieldScreen>
      <FrameHeader size="large" title={isDoctor ? t('messages.titleDoctor') : t('messages.title')} subtitle={t(`messages.sub.${bucket}`)} />
      <View style={styles.who}>
        <View style={styles.whoText}>
          <Text style={styles.whoName} numberOfLines={2}>{others.data ?? t('common.loading')}</Text>
          {whoLine ? <Text style={styles.whoLine} numberOfLines={2}>{whoLine}</Text> : null}
        </View>
        <View style={styles.whoAvatar}>
          <Text maxScale={1} style={styles.whoInitial}>{initialOf(others.data)}</Text>
        </View>
      </View>
      <KeyboardAvoidingView
        style={styles.body}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={80}
      >
        <FlatList
          ref={listRef}
          data={data}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          renderItem={({ item, index }) => {
            const mine = item.sender_id === me;
            const newDay = index === 0 || dayKey(data[index - 1].created_at) !== dayKey(item.created_at);
            return (
              <View style={styles.row}>
                {newDay ? <Text style={styles.day}>{formatLongDate(item.created_at)}</Text> : null}
                <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                  <Text style={mine ? styles.mineText : styles.theirsText}>{item.body_text ?? '…'}</Text>
                  <Text style={[styles.time, mine && styles.mineTime]}>
                    {formatClock(item.created_at)}
                    {mine ? ` · ${t('messages.sent')}` : item.sender?.display_name ? ` · ${isolate(item.sender.display_name)}` : ''}
                  </Text>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.muted}>{msgs.isLoading ? t('common.loading') : t('messages.noMessages')}</Text>
            </View>
          }
        />

        {failed ? <Text style={styles.error}>{t('messages.sendFailed')}</Text> : null}
        <View ref={kb.ref} style={styles.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={one ? tf('messages.writeTo', { name: isolate(one.name) }) : t('messages.placeholder')}
            placeholderTextColor={colors.slateInk}
            multiline
            style={styles.input}
            editable={!sending}
            accessibilityLabel={t('messages.placeholder')}
          />
          <Pressable
            onPress={send}
            disabled={!canSend}
            style={({ pressed }) => [styles.sendBtn, !canSend && styles.disabled, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
            accessibilityLabel={t('messages.send')}
          >
            <Feather name="arrow-up" size={24} color={colors.textInverse} />
          </Pressable>
        </View>
        {kb.pad ? <View style={{ height: kb.pad }} /> : null}
      </KeyboardAvoidingView>
      {kb.pad ? null : <RoleTabBar active={bucket === 'family' ? 'circle' : 'home'} />}
    </FieldScreen>
  );
}

const styles = StyleSheet.create({
  // Information card with the other person: white, radius 16, padding 16; name 18 bold
  // #151934; avatar 52 #e8eaf6 with a white 3 px ring and a navy initial.
  who: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    marginHorizontal: 23, marginTop: 15,
    backgroundColor: colors.surface, borderRadius: radius.notice, padding: space.m,
  },
  whoText: { flex: 1, minWidth: 0 },
  whoName: { fontFamily: fontFor(700), fontSize: 18, lineHeight: 30, color: colors.cardInk, textAlign: 'left' },
  whoLine: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.slateInk, textAlign: 'left' },
  whoAvatar: {
    width: 52, height: 52, borderRadius: 26, borderWidth: 3, borderColor: colors.surface,
    backgroundColor: colors.periwinkle, alignItems: 'center', justifyContent: 'center',
  },
  whoInitial: { fontFamily: fontFor(700, { latin: true }), fontSize: 21, color: colors.navyInk },
  body: { flex: 1 },
  // Figma 187:931: a 346-wide column from x 23, 18 between rows.
  list: { paddingHorizontal: 23, paddingTop: 18, paddingBottom: 18, gap: 18, flexGrow: 1 },
  row: { gap: 18 },
  day: { fontFamily: fontFor(400), fontSize: 12, lineHeight: 20, color: colors.textInverse, textAlign: 'center' },
  // Bubbles: 320 wide, padding 18, radius 22, text 17/28, meta 11. Both start at the left
  // as the frame draws them; mine are navy with "Sent ✓✓", theirs white with the name.
  bubble: { width: 320, maxWidth: '92%', padding: 18, borderRadius: 22, gap: 6 },
  mine: { alignSelf: 'flex-start', backgroundColor: colors.navyInk },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface },
  mineText: { fontFamily: fontFor(400), fontSize: 17, lineHeight: 28, color: colors.textInverse, textAlign: 'left' },
  theirsText: { fontFamily: fontFor(400), fontSize: 17, lineHeight: 28, color: colors.cardInk, textAlign: 'left' },
  time: { fontFamily: fontFor(400), fontSize: 11, lineHeight: 18, color: colors.slateInk, textAlign: 'left' },
  mineTime: { color: colors.bubbleMeta },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: space.xxl },
  muted: { fontFamily: fontFor(400), fontSize: 15, color: colors.onPrimaryMuted },
  error: { fontFamily: fontFor(400), fontSize: 13, color: colors.textInverse, paddingHorizontal: space.l },
  // Composer: white, radius 20, padding 12; 48 round navy send button.
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.s,
    marginHorizontal: 23,
    marginBottom: 12,
    padding: 6,
    paddingLeft: 12,
    backgroundColor: colors.surface,
    borderRadius: 20,
  },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 140,
    paddingHorizontal: space.xs,
    paddingVertical: 12,
    fontFamily: fontFor(400),
    fontSize: 16,
    lineHeight: 24,
    color: colors.cardInk,
    textAlign: 'left',
  },
  sendBtn: {
    width: touch.default,
    height: touch.default,
    borderRadius: touch.default / 2,
    backgroundColor: colors.navyInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.45 },
});
