// Rafiq — the chat. Figma "05 · Rafiq text conversation" (115:117) and
// "04 · Rafiq voice and mood" (115:15), with the founder's changes (Q4): no video,
// microphone, emoji or image buttons; the phone icon opens the dialer to the
// caregiver; "talk" is read-aloud plus mood (no voice input).
//
// Built-in logic (lib/rafiqChat): replies from real data or a kind "I don't know" with
// suggestion chips — never an invented medical answer. Rafiq starts the conversation
// with medicine reminders and the morning / evening check-in. Caregivers see only the
// mood (founder, 4g).
//
// Model chat (Rafiq chat, step34): an elder whose account may use it is asked once — as
// Rafiq's first message in the chat, Allow / Not now (step34e, founder 2026-12-07; it is
// turned off in Settings); after Allow, typed messages are answered by rafiq-chat (the
// model), with the built-in replies as the fallback. Caregivers get the same message for
// their own yes (step34d). Rafiq's actions (step34e) ask yes / no with two buttons. The function is warmed up when the
// screen opens, and a typing bubble shows while the reply is on its way.
//
// The elder talks about themselves; caregivers and doctors ask about the elder they
// look after (Rafiq's details screen, /rafiq, is one tap away).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Image, Keyboard, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { Feather } from '@react-native-vector-icons/feather';
import { RoleTabBar } from '@/components/dashboard';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from '@/navigation/router';
import { safeBack } from '@/lib/nav';
import { takeOrPickPhoto } from '@/lib/pickImages';
import { SosButton } from '@/components/SosButton';
import {
  BellIcon, CameraIcon, ChevronLeftIcon, KeyboardIcon, PhoneIcon, PhoneOffIcon, SendIcon, SpeakerIcon,
} from '@/components/icons';
import { supabase } from '@/lib/supabase';
import { useRafiqCard } from '@/lib/rafiq';
import { useCircleCorners, useElderStats, useTodayDoses } from '@/lib/elderHomeData';
import { dialable, elderDoses } from '@/lib/elderHome';
import { shortWhen } from '@/components/VitalCards';
import { useSelfProfile } from '@/lib/useSelfProfile';
import { useMoodNotice } from '@/lib/moodNotice';
import { formatClock, formatTime, getLocale, t, tf } from '@/lib/i18n';
import type { ChatContext, Chip } from '@/lib/rafiqChat/engine';
import { type StoredMsg, confirmLang, useRafiqChat } from '@/lib/rafiqChat/useRafiqChat';
import {
  CONSENT_LATER_MS, askRafiqFamily, askRafiqFamilyPhoto, consentLaterKey, familyConsentLaterKey, rafiqLlmKey, saveRafiqConsent, saveRafiqFamilyConsent,
  useRafiqFamilyLlm, useRafiqLlm, warmUpRafiq, warmUpRafiqFamily,
} from '@/lib/rafiqChat/llm';
import * as C from '@/lib/rafiqChat/consentCopy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useKeyboardPad } from '@/lib/keyboardPad';
import { useQueryClient } from '@tanstack/react-query';
import { SHOW_CALL_BUTTONS, SHOW_RAFIQ_VOICE } from '@/lib/hiddenUi';
import { speak, speechAvailable, stopSpeaking, useSpeaking } from '@/lib/speech';
import { useA11y } from '@/stores/a11yStore';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { colors, radius, textStyle, type TextToken } from '@/theme/tokens';

type Circle = { circle_id: string; elder_id: string; elder_name: string | null; is_elder: boolean };
const firstName = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0] ?? '';

export default function RafiqChatScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ elderId?: string; ask?: string; at?: string }>();
  const userId = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => bucketForRole(s.role)) ?? 'family';
  const isElder = role === 'elder';
  const lang = getLocale() === 'ar' ? 'ar' : 'en';

  const self = useSelfProfile();
  const moodNotice = useMoodNotice(userId, isElder);
  const circles = useQuery<Circle[]>({
    queryKey: ['my_circles'],
    enabled: !isElder,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_circles');
      if (error) throw error;
      return (data ?? []) as Circle[];
    },
  });
  const elders = useMemo(() => (circles.data ?? []).filter((c) => !c.is_elder), [circles.data]);
  const [picked, setPicked] = useState<string | undefined>(params.elderId);
  const subject = isElder ? userId : (picked ?? elders[0]?.elder_id);
  const subjectName = isElder ? firstName(self.data?.display_name)
    : firstName(elders.find((e) => e.elder_id === subject)?.elder_name);

  const doseRows = useTodayDoses(subject);
  const stats = useElderStats(subject);
  const card = useRafiqCard(subject);
  const corners = useCircleCorners(isElder ? userId : undefined);
  const elderPhone = useQuery({
    queryKey: ['rafiq_chat_elder_phone', subject],
    enabled: !isElder && role === 'family' && !!subject,
    queryFn: async () => {
      const { data } = await supabase.from('profiles').select('phone_e164').eq('id', subject!).maybeSingle();
      return dialable((data?.phone_e164 as string | null | undefined) ?? null);
    },
  });

  // Recomputed each minute so a dose turns "due" while the chat is open.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const id = setInterval(() => setMinute(Math.floor(Date.now() / 60_000)), 30_000);
    return () => clearInterval(id);
  }, []);
  const doses = useMemo(
    () => (doseRows.data ? elderDoses(doseRows.data, minute * 60_000).doses : null),
    [doseRows.data, minute],
  );

  const ready = !!userId && !!subject && (doseRows.isFetched || doseRows.isError);
  const ctx: ChatContext | null = useMemo(() => (ready ? {
    role,
    lang,
    me: firstName(self.data?.display_name),
    name: subjectName,
    doses,
    stats: stats.data ?? null,
    card: card.data ?? null,
    fmtTime: (iso) => formatTime(iso),
    fmtWhen: (iso) => shortWhen(iso),
  } : null), [ready, role, lang, self.data?.display_name, subjectName, doses, stats.data, card.data]);

  const llm = useRafiqLlm(userId, isElder);
  // Caregivers (step34d): the model answers about THIS elder's medicines and readings only
  // when the elder said yes (with the family line) and this caregiver said yes.
  const isFamily = role === 'family';
  const fam = useRafiqFamilyLlm(userId, subject, isFamily);
  const famOn = isFamily && fam.data?.available === true && fam.data.enabled;
  const llmOn = (isElder && llm.data?.available === true && llm.data.enabled) || famOn;
  const askFamily = useCallback((text: string, confirmId?: string) => askRafiqFamily(subject!, text, confirmId), [subject]);
  const askFamilyPhoto = useCallback((photo: { uri: string; mimeType?: string }) => askRafiqFamilyPhoto(subject!, photo), [subject]);
  const chat = useRafiqChat(userId, subject, ctx, llmOn, famOn ? askFamily : undefined, famOn ? askFamilyPhoto : undefined);

  // step35c: a meal reminder's "Ask Rafiq for the recipe" opens here with «وصفة <meal>»: sent
  // once (per tap), when the chat and Rafiq's own settings have loaded.
  const asked = useRef<string | null>(null);
  const sendChat = chat.send;
  useEffect(() => {
    const q = (params.ask ?? '').trim().slice(0, 200);
    const key = `${params.at ?? ''}|${q}`;
    if (!q || asked.current === key || !chat.loaded || !ctx || (isElder && !llm.isFetched)) return;
    asked.current = key;
    sendChat(q);
  }, [params.ask, params.at, chat.loaded, ctx, isElder, llm.isFetched, sendChat]);

  // Boot the model function as the screen opens, so the first reply isn't slow.
  useEffect(() => {
    if (famOn) warmUpRafiqFamily();
    else if (llmOn) warmUpRafiq();
  }, [llmOn, famOn]);

  // The consent is Rafiq's message in the chat (step34e): asked once, again after 7 days
  // after "Not now". An elder who said yes BEFORE the family line existed is asked again
  // (step34d), with the new lines marked.
  const qc = useQueryClient();
  const [later, setLater] = useState<{ elder: boolean; family: boolean } | null>(null);
  useEffect(() => {
    if (!userId) return;
    const recent = (v: string | null) => !!v && Date.now() - Number(v) < CONSENT_LATER_MS;
    void Promise.all([consentLaterKey(userId), familyConsentLaterKey(userId)].map((k) => AsyncStorage.getItem(k).catch(() => null)))
      .then(([a, b]) => setLater({ elder: recent(a), family: recent(b) }));
  }, [userId]);
  const needElder = isElder && !!later && !later.elder && llm.data?.available === true && !(llm.data.enabled && llm.data.familyAck);
  const needFamily = isFamily && !!later && !later.family && fam.data?.available === true && !fam.data.enabled;
  const elderGender = useQuery({
    queryKey: ['rafiq_chat_elder_gender', subject],
    enabled: needFamily && !!subject,
    queryFn: async () => {
      const { data } = await supabase.from('profiles').select('gender').eq('id', subject!).maybeSingle();
      const g = data?.gender;
      return g === 'female' || g === 'male' ? g : null;
    },
  });
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentErr, setConsentErr] = useState<string | null>(null);
  const allow = async (gender?: 'male' | 'female') => {
    if (!userId) return;
    setConsentBusy(true); setConsentErr(null);
    try {
      if (needElder) {
        const d = llm.data!;
        await saveRafiqConsent(userId, { chat: true, mood: d.enabled && d.moodShared, images: d.enabled && d.imagesShared, gender, familyAck: true });
        await qc.invalidateQueries({ queryKey: rafiqLlmKey(userId) });
      } else {
        await saveRafiqFamilyConsent(true);
        await qc.invalidateQueries({ queryKey: ['rafiq_family_llm'] });
      }
    } catch {
      setConsentErr(C.SAVE_FAILED[lang]);
    } finally { setConsentBusy(false); }
  };
  const notNow = () => {
    const key = needElder ? consentLaterKey(userId) : familyConsentLaterKey(userId);
    void AsyncStorage.setItem(key, String(Date.now())).catch(() => undefined);
    setLater((l) => l && (needElder ? { ...l, elder: true } : { ...l, family: true }));
  };
  const consent: ConsentCard | undefined = needElder ? {
    title: C.TITLE[lang],
    lines: C.elderConsentLines().map((l) => ({
      icon: l.icon, text: l[lang],
      isNew: !!llm.data?.enabled && !llm.data.familyAck && (l.icon === C.FAMILY_LINE_ICON || l.icon === C.ACTIONS_ICON),
    })),
    details: [...C.DETAILS[lang], C.ACTIONS_LINE[lang]],
    allow: llm.data?.gender ? [{ label: C.ALLOW[lang] }] : (['male', 'female'] as const).map((g) => ({ label: `${C.ALLOW[lang]} · ${C.HONORIFIC[g]}`, gender: g })),
  } : needFamily && elderGender.isFetched ? (() => {
    const fc = C.familyCopy(subjectName || '…', elderGender.data ?? null);
    const relay = C.familyRelayLine(subjectName || '…', elderGender.data ?? null);
    return {
      title: fc.TITLE[lang],
      lines: [...fc.SHORT, relay].map((l) => ({ icon: l.icon, text: l[lang] })),
      allow: [{ label: C.ALLOW[lang] }],
    };
  })() : undefined;

  const caregiverPhone = dialable(corners.data?.caregiver?.phone_e164 ?? null);
  const dialNumber = isElder ? caregiverPhone : elderPhone.data ?? null;
  const dial = (n: string | null) => n && Linking.openURL(`tel:${n}`);

  const onChip = (chip: Chip) => {
    const of = !isElder && subjectName;
    if (chip === 'meds') chat.ask('meds', of ? tf('rc.chip.medsOf', { name: subjectName }) : t('rc.chip.meds'));
    if (chip === 'readings') chat.ask('readings', of ? tf('rc.chip.readingsOf', { name: subjectName }) : t('rc.chip.readings'));
    if (chip === 'mood') chat.askMood(t('rc.chip.mood'));
    if (chip === 'help') chat.ask('help', t('rc.chip.help'));
    if (chip === 'insights' && subject) router.push({ pathname: '/rafiq', params: { elderId: subject } });
    if (chip === 'call') dial(caregiverPhone);
  };

  const noElder = !isElder && circles.isFetched && elders.length === 0;

  return (
    <RafiqChatView
      isElder={isElder}
      lang={lang}
      msgs={chat.msgs}
      typing={chat.typing}
      llmOn={llmOn}
      subjectName={subjectName}
      loading={!chat.loaded || (!ctx && !noElder)}
      noElder={noElder}
      elders={isElder ? [] : elders.map((e) => ({ id: e.elder_id, name: firstName(e.elder_name) }))}
      subject={subject}
      onPickElder={setPicked}
      canCall={!!dialNumber && (!isElder || SHOW_CALL_BUTTONS)}
      callLabel={isElder ? t('rc.callCaregiver') : tf('rc.callElder', { name: subjectName })}
      onCall={() => dial(dialNumber)}
      canCallFamily={!!caregiverPhone}
      chipLabel={(c) => chipLabel(c, isElder, subjectName)}
      onChip={onChip}
      onSend={chat.send}
      onPhoto={(isElder && llmOn) || famOn ? (src) => void takeOrPickPhoto(src).then((ph) => {
        if (ph === 'cancel') return;
        if (ph === 'denied') Alert.alert(t('rc.photo.title'), t('rc.photo.noCamera'));
        else if (ph === 'error') Alert.alert(t('rc.photo.title'), t('rc.photo.pickFailed'));
        else chat.sendPhoto(ph, t('rc.photo.sent'), t('rc.photo.failed'));
      }) : undefined}
      onDose={chat.answerDose}
      onMood={chat.pickMood}
      moodNotice={isElder && moodNotice.data !== false}
      onDialHelp={(phone) => dial(phone)}
      onBell={isElder ? undefined : () => router.push('/notifications')}
      onConfirm={chat.answerConfirm}
      onChoice={chat.pickChoice}
      consent={consent ? { ...consent, busy: consentBusy, err: consentErr, onAllow: (g) => void allow(g), onLater: notNow } : undefined}
    />
  );
}

function chipLabel(c: Chip, isElder: boolean, name: string): string {
  if (c === 'meds') return !isElder && name ? tf('rc.chip.medsOf', { name }) : t('rc.chip.meds');
  if (c === 'readings') return !isElder && name ? tf('rc.chip.readingsOf', { name }) : t('rc.chip.readings');
  return t(`rc.chip.${c}`);
}

/** Rafiq's consent message (step34e): the approved lines in the app's language. */
export type ConsentCard = {
  title: string;
  lines: { icon: string; text: string; isNew?: boolean }[];
  /** the full approved text, behind "Details" (elder) */
  details?: string[];
  /** one Allow, or one per يا حاج / يا حاجة when Rafiq doesn't know yet */
  allow: { label: string; gender?: 'male' | 'female' }[];
};

export type RafiqChatProps = {
  isElder: boolean;
  lang: 'ar' | 'en';
  msgs: StoredMsg[];
  /** a model reply is on its way */
  typing?: boolean;
  /** the elder uses the model chat (changes the privacy line) */
  llmOn?: boolean;
  /** the elder's first name (caregiver view) */
  subjectName?: string;
  loading: boolean;
  noElder: boolean;
  elders: { id: string; name: string }[];
  subject: string | undefined;
  onPickElder: (id: string) => void;
  canCall: boolean;
  callLabel: string;
  onCall: () => void;
  canCallFamily: boolean;
  chipLabel: (c: Chip) => string;
  onChip: (c: Chip) => void;
  onSend: (text: string) => void;
  /** D2: elders with the model chat on: a photo from the camera or the library */
  onPhoto?: (source: 'camera' | 'library') => void;
  onDose: (msgId: string, status: 'done' | 'snoozed') => void;
  onMood: (msgId: string, mood: 1 | 2 | 3) => void;
  /** Elder only: say under the mood question that "Sad" (mood 1) tells the family. */
  moodNotice?: boolean;
  onDialHelp: (phone: string) => void;
  /** Caregivers and doctors (frame 187:1534): the blue bell → notifications. */
  onBell?: () => void;
  /** step34e: yes / no under an action question, and a name chip */
  onConfirm?: (msgId: string, yes: boolean) => void;
  onChoice?: (msgId: string, choice: string) => void;
  /** the consent message, shown at the end of the chat until Allow / Not now */
  consent?: ConsentCard & { busy: boolean; err: string | null; onAllow: (g?: 'male' | 'female') => void; onLater: () => void };
};

/** The screen itself, data in, events out — also rendered by the emulator-only design preview. */
export function RafiqChatView(p: RafiqChatProps) {
  const [mode, setMode] = useState<'chat' | 'talk'>('chat');
  const [ttsMissing, setTtsMissing] = useState(false);
  // The tab bar steps aside while the keyboard is up, so the message field keeps its room.
  const [kbUp, setKbUp] = useState(false);
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKbUp(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbUp(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  // Frame 187:3053: an open mood question sits at the top, under Voice / Chat.
  const moodMsg = p.isElder && mode === 'chat' ? [...p.msgs].reverse().find((m) => m.mood && !m.moodPicked) : undefined;
  const speaking = useSpeaking();
  // "Read messages aloud" in Language and accessibility: the speaker beside each message.
  // (Voice has its own button and stays as it is.)
  const readButtons = useA11y((s) => s.prefs.read_aloud);
  useEffect(() => () => stopSpeaking(), []);

  // The speaker beside a message also stops the reading.
  const onSpeaker = (text: string) => (speaking ? stopSpeaking() : void readAloud(text));
  const readAloud = async (text: string) => {
    const ok = await speak(text, p.lang);
    setTtsMissing(!ok);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={safeBack} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('common.back')} style={styles.back}>
          <ChevronLeftIcon />
        </Pressable>
        <Image source={require('@/assets/brand/mark-blue.png')} style={styles.mark} resizeMode="contain" accessibilityIgnoresInvertColors />
        <Text style={styles.title}>{t('rc.title')}</Text>
        <View style={styles.flex} />
        {p.isElder ? <View><SosButton variant="pill" /></View> : null}
        {p.canCall ? (
          <Pressable onPress={p.onCall} hitSlop={10} style={styles.headerIcon} accessibilityRole="button" accessibilityLabel={p.callLabel}>
            <PhoneIcon size={20} color={colors.textPrimary} />
          </Pressable>
        ) : null}
        {p.onBell ? (
          <Pressable onPress={p.onBell} hitSlop={8} style={styles.bell} accessibilityRole="button" accessibilityLabel={t('more.notifications')}>
            <BellIcon size={20} color={colors.textInverse} />
          </Pressable>
        ) : null}
      </View>

      {SHOW_RAFIQ_VOICE ? <View style={styles.modes}>
        {(['talk', 'chat'] as const).map((m) => {
          const on = mode === m;
          const c = on ? colors.textInverse : '#000000';
          return (
            <Pressable key={m} onPress={() => setMode(m)} style={[styles.mode, on && styles.modeOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              {m === 'chat' ? <KeyboardIcon color={c} /> : <SpeakerIcon size={22} color={c} />}
              <Text style={[styles.modeLabel, { color: c }]}>{t(`rc.${m}`)}</Text>
            </Pressable>
          );
        })}
      </View> : null}

      {p.elders.length > 1 ? (
        <View style={styles.elders}>
          {p.elders.map((e) => (
            <Pressable key={e.id} onPress={() => p.onPickElder(e.id)} style={[styles.elderChip, p.subject === e.id && styles.elderChipOn]} accessibilityRole="button">
              <Text style={[styles.chipText, p.subject === e.id && { color: colors.textInverse }]}>{e.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {moodMsg && !p.noElder ? (
        <View style={[styles.moodTop, !SHOW_RAFIQ_VOICE && styles.moodTopAlone]}>
          <Text style={styles.moodTitle}>{t('rc.howFeel')}</Text>
          <MoodFaces onPick={(v) => p.onMood(moodMsg.id, v)} notice={p.moodNotice} />
        </View>
      ) : null}

      {p.noElder ? (
        <Text style={styles.empty}>{t('rc.noElder')}</Text>
      ) : mode === 'chat' ? (
        <ChatList {...p} onRead={onSpeaker} speaking={speaking} ttsMissing={ttsMissing} readButtons={readButtons} />
      ) : (
        <TalkPanel {...p} speaking={speaking} ttsMissing={ttsMissing} onRead={readAloud} />
      )}

      {!p.noElder ? <Composer onSend={p.onSend} onPhoto={p.onPhoto} /> : null}
      {kbUp ? null : <RoleTabBar active="rafiq" />}
    </SafeAreaView>
  );
}

function ChatList(p: RafiqChatProps & { onRead: (text: string) => void; speaking: boolean; ttsMissing: boolean; readButtons: boolean }) {
  const list = useRef<FlatList<StoredMsg>>(null);
  const toEnd = useCallback(() => {
    list.current?.scrollToEnd({ animated: true });
    setTimeout(() => list.current?.scrollToEnd({ animated: true }), 120);
  }, []);
  const lastRafiq = [...p.msgs].reverse().find((m) => m.from === 'rafiq')?.id;
  const e = p.isElder;
  return (
    <FlatList
      ref={list}
      data={p.msgs}
      keyExtractor={(m) => m.id}
      contentContainerStyle={styles.list}
      // Again on the next frame: the reply replaces "typing…" and its Yes/No buttons lay out a
      // moment later, so one scroll stopped short and hid them (tablet, 2026-12-07). Also when
      // the list gets shorter (keyboard open).
      onContentSizeChange={toEnd}
      onLayout={toEnd}
      ListHeaderComponent={
        <View style={styles.listHead}>
          <Text style={styles.private}>{e ? t(p.llmOn ? 'rc.privateLlm' : 'rc.private')
            : p.llmOn ? tf('rc.privateCarerLlm', { name: p.subjectName ?? '' }) : t('rc.privateCarer')}</Text>
          {p.ttsMissing ? <Text style={styles.private}>{t('rc.noTts')}</Text> : null}
        </View>
      }
      ListEmptyComponent={p.loading ? <Text style={styles.empty}>{t('common.loading')}</Text> : null}
      ListFooterComponent={p.typing ? (
        <View style={styles.rafiqRow} accessibilityLiveRegion="polite">
          <View style={[styles.bubble, styles.rafiqBubble]}><Text style={[styles.bubbleText, styles.typing]}>{t('rc.typing')}</Text></View>
        </View>
      ) : p.consent && !p.loading ? <ConsentMessage c={p.consent} lang={p.lang} elder={e} /> : null}
      renderItem={({ item: m, index }) => m.from === 'me' ? (
        e ? (
          <View style={styles.meRow}>
            <View style={[styles.bubble, styles.meBubble]}>
              {m.imageUri ? <Image source={{ uri: m.imageUri }} style={styles.photo} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
              <Text style={[styles.bubbleText, styles.meText]}>{m.text}</Text>
            </View>
          </View>
        ) : (
          // Frame 187:1534: caregivers' messages are labelled cards ("You · 9:16 AM").
          <View style={[styles.card, styles.cardMe]}>
            <Text style={styles.cardLabel}>{tf('rc.youAt', { time: formatClock(m.at) })}</Text>
            {m.imageUri ? <Image source={{ uri: m.imageUri }} style={styles.photo} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
            <Text style={styles.cardText}>{m.text}</Text>
          </View>
        )
      ) : (
        <View style={styles.rafiqRow}>
          <View style={[styles.rafiqLine, !e && styles.rafiqLineCard]}>
            {e ? (
              <View style={[styles.bubble, styles.rafiqBubble]}><Text style={styles.bubbleText}>{m.text}</Text></View>
            ) : (
              <View style={[styles.card, index === 0 ? styles.cardFirst : styles.cardRafiq]}>
                <Text style={styles.cardLabel}>{tf('rc.rafiqAt', { time: formatClock(m.at) })}</Text>
                <Text style={styles.cardText}>{m.text}</Text>
              </View>
            )}
            {speechAvailable && p.readButtons ? (
              <Pressable onPress={() => p.onRead(m.text)} hitSlop={8} style={styles.read} accessibilityRole="button" accessibilityLabel={t(p.speaking ? 'rc.stopReading' : 'rc.readAloud')}>
                {p.speaking ? <Feather name="square" size={18} color={colors.primary} /> : <SpeakerIcon size={20} />}
              </Pressable>
            ) : null}
          </View>

          {m.help?.length ? m.help.map((h) => (
            <Pressable key={h.phone} onPress={() => p.onDialHelp(h.phone)} style={[styles.action, styles.helpBtn, e && styles.elderBtn]} accessibilityRole="button">
              <PhoneIcon size={18} color={colors.textInverse} />
              <Text style={[styles.actionText, { color: colors.textInverse }]}>{tf('rc.callHelp', { label: h.label[p.lang], phone: h.phone })}</Text>
            </Pressable>
          )) : null}

          {m.dose && !m.dose.answered ? (
            <View style={styles.actions}>
              <Pressable onPress={() => p.onDose(m.id, 'done')} style={[styles.action, styles.actionPrimary, e && styles.elderBtn]} accessibilityRole="button">
                <Text style={[styles.actionText, { color: colors.textInverse }]}>{t('eh.tookIt')}</Text>
              </Pressable>
              <Pressable onPress={() => p.onDose(m.id, 'snoozed')} style={[styles.action, e && styles.elderBtn]} accessibilityRole="button">
                <Text style={styles.actionText}>{t('eh.remindMe')}</Text>
              </Pressable>
            </View>
          ) : null}


          {m.confirm && !m.confirm.answered && m.id === lastRafiq && p.onConfirm ? (
            <View style={styles.actions}>
              <Pressable onPress={() => p.onConfirm!(m.id, true)} style={[styles.action, styles.actionPrimary, e && styles.elderBtn]} accessibilityRole="button">
                <Text style={[styles.actionText, { color: colors.textInverse }]}>{confirmLang(m.text, p.lang) === 'ar' ? 'أيوه' : 'Yes'}</Text>
              </Pressable>
              <Pressable onPress={() => p.onConfirm!(m.id, false)} style={[styles.action, e && styles.elderBtn]} accessibilityRole="button">
                <Text style={styles.actionText}>{confirmLang(m.text, p.lang) === 'ar' ? 'لا' : 'No'}</Text>
              </Pressable>
            </View>
          ) : null}

          {m.choices?.length && m.id === lastRafiq && p.onChoice ? (
            <View style={styles.chips}>
              {m.choices.map((c) => (
                <Pressable key={c} onPress={() => p.onChoice!(m.id, c)} style={[styles.chip, e && styles.elderBtn]} accessibilityRole="button">
                  <Text style={styles.chipText}>{c}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {m.id === lastRafiq && m.chips?.length ? (
            <View style={styles.chips}>
              {m.chips.filter((c) => c !== 'call' || p.canCallFamily).map((c) => (
                <Pressable key={c} onPress={() => p.onChip(c)} style={[styles.chip, e && styles.elderBtn]} accessibilityRole="button">
                  <Text style={styles.chipText}>{p.chipLabel(c)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      )}
    />
  );
}

function ConsentMessage({ c, lang, elder }: { c: NonNullable<RafiqChatProps['consent']>; lang: 'ar' | 'en'; elder: boolean }) {
  const [details, setDetails] = useState(false);
  const rtl = lang === 'ar' ? styles.rtl : null;
  return (
    <View style={styles.rafiqRow}>
      <View style={[styles.bubble, styles.rafiqBubble, styles.consent]}>
        <Text style={[styles.consentTitle, rtl]}>{c.title}</Text>
        {c.lines.map((l) => (
          <View key={l.icon} style={[styles.consentLine, lang === 'ar' && styles.rowRev]}>
            <Text style={styles.consentIcon}>{l.icon}</Text>
            <View style={styles.flex}>
              {l.isNew ? <Text style={[styles.badge, lang === 'ar' ? { alignSelf: 'flex-end' } : null]}>{C.NEW_BADGE}</Text> : null}
              <Text style={[styles.bubbleText, rtl]}>{l.text}</Text>
            </View>
          </View>
        ))}
        {c.details ? (
          <Pressable onPress={() => setDetails((d) => !d)} accessibilityRole="button" style={styles.detailsBtn}>
            <Text style={[styles.link, rtl]}>{details ? '▾' : '▸'} {C.DETAILS_LABEL[lang]}</Text>
          </Pressable>
        ) : null}
        {details && c.details ? c.details.map((d, i) => <Text key={i} style={[styles.detailsText, rtl]}>{d}</Text>) : null}
      </View>
      {c.err ? <Text style={[styles.consentErr, rtl]}>{c.err}</Text> : null}
      <View style={styles.actions}>
        {c.allow.map((a) => (
          <Pressable key={a.label} onPress={() => c.onAllow(a.gender)} disabled={c.busy} style={[styles.action, styles.actionPrimary, elder && styles.elderBtn, c.busy && { opacity: 0.5 }]} accessibilityRole="button">
            <Text style={[styles.actionText, { color: colors.textInverse }]}>{a.label}</Text>
          </Pressable>
        ))}
        <Pressable onPress={c.onLater} disabled={c.busy} style={[styles.action, elder && styles.elderBtn]} accessibilityRole="button">
          <Text style={styles.actionText}>{C.NOT_NOW[lang]}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function MoodFaces({ onPick, notice }: { onPick: (v: 1 | 2 | 3) => void; notice?: boolean }) {
  // Frame 187:3053: Good / Tired / Sad, three equal lavender buttons.
  const faces: { v: 1 | 2 | 3; key: string }[] = [
    { v: 3, key: 'rc.mood.good' },
    { v: 2, key: 'rc.mood.okay' },
    { v: 1, key: 'rc.mood.low' },
  ];
  return (
    <View style={styles.moodBox}>
      <View style={styles.faces}>
        {faces.map((f) => (
          <Pressable key={f.v} onPress={() => onPick(f.v)} style={({ pressed }) => [styles.face, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={t(f.key)}>
            <Text style={styles.faceLabel}>{t(f.key)}</Text>
          </Pressable>
        ))}
      </View>
      {notice ? <Text style={styles.moodNote}>{t('rc.mood.notice')}</Text> : null}
    </View>
  );
}

function TalkPanel(p: RafiqChatProps & { speaking: boolean; ttsMissing: boolean; onRead: (text: string) => void }) {
  const last = [...p.msgs].reverse().find((m) => m.from === 'rafiq');
  const moodMsg = p.isElder ? [...p.msgs].reverse().find((m) => m.mood && !m.moodPicked) : undefined;
  // In Voice, Rafiq reads each new reply out loud (typed in the field below) — only messages
  // that arrive after Voice opened, never history that finishes loading meanwhile.
  const opened = useRef(Date.now());
  const seen = useRef(last?.id);
  useEffect(() => {
    if (!last || last.id === seen.current) return;
    seen.current = last.id;
    if (p.loading || last.at < opened.current - 2000) return;
    p.onRead(last.text);
  }, [last, p]);
  // The frame's orb is 266 high (cut, below). On a shorter screen it shrinks so the button —
  // and a waiting mood question — still show without scrolling.
  // On a short screen the top space shrinks first, then the orb; below a third it is left out,
  // so the button and a waiting mood question (with its family line) never need scrolling.
  const [room, setRoom] = useState(0);
  const base = 22 + 77 + 39 + 44 + 16 + (moodMsg ? 165 : 0);
  const tight = !!room && room - 56 - base < 266 * 0.6;
  const pad = tight ? 16 : 56;
  const k = room ? Math.min(1, (room - pad - base) / 266) : 1;
  const showOrb = k >= 0.33;
  return (
    <ScrollView style={styles.flex} contentContainerStyle={[styles.talk, { paddingTop: pad }]} onLayout={(e) => setRoom(e.nativeEvent.layout.height)}>
      <Text style={styles.listening}>{p.speaking ? t('rc.speakingNow') : t('rc.talkHint')}</Text>
      {showOrb ? (
        <Pressable onPress={() => last && p.onRead(last.text)} disabled={!last} accessibilityRole="button" accessibilityLabel={t('rc.readAloud')} style={[styles.orbWrap, { width: 214 * k, height: 266 * k }]}>
          <Image source={require('@/assets/brand/rafiq-orb.png')} style={{ width: 214 * k, height: 303 * k }} resizeMode="contain" />
        </Pressable>
      ) : null}
      <Wave on={p.speaking} />
      {p.speaking ? (
        <Pressable onPress={stopSpeaking} style={styles.stop} accessibilityRole="button">
          <PhoneOffIcon />
          <Text style={styles.stopText}>{t('rc.stop')}</Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => last && p.onRead(last.text)} disabled={!last} style={styles.readBig} accessibilityRole="button">
          <SpeakerIcon size={20} color={colors.textInverse} />
          <Text style={styles.stopText}>{t('rc.readAloud')}</Text>
        </Pressable>
      )}
      {/* The mood question first (it waits for an answer), then the last message written out. */}
      {moodMsg ? (
        <View style={styles.talkMood}>
          <Text style={styles.talkMoodTitle}>{t('rc.howFeel')}</Text>
          <MoodFaces onPick={(v) => p.onMood(moodMsg.id, v)} notice={p.moodNotice} />
        </View>
      ) : null}
      <Text style={styles.talkText} numberOfLines={4}>{last?.text ?? t('rc.noMessage')}</Text>
      {p.ttsMissing ? <Text style={styles.private}>{t('rc.noTts')}</Text> : null}
    </ScrollView>
  );
}

/** The frame's nine wave bars; they pulse while Rafiq is reading. */
function Wave({ on }: { on: boolean }) {
  const H = [20, 48, 64, 32, 72, 80, 56, 38, 24];
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setTick((n) => n + 1), 180);
    return () => clearInterval(id);
  }, [on]);
  return (
    <View style={styles.wave} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {H.map((h, i) => {
        const k = on ? 0.55 + 0.45 * Math.abs(Math.sin((tick + i * 1.7) * 0.9)) : 0.35;
        return <View key={i} style={[styles.bar, { height: Math.max(8, Math.round(h * k)) }]} />;
      })}
    </View>
  );
}

function Composer({ onSend, onPhoto }: { onSend: (text: string) => void; onPhoto?: (source: 'camera' | 'library') => void }) {
  const [draft, setDraft] = useState('');
  // Two big plain choices; nothing is sent until a photo is taken or picked.
  const photo = () => onPhoto && Alert.alert(t('rc.photo.title'), t('rc.photo.body'), [
    { text: t('rc.photo.camera'), onPress: () => onPhoto('camera') },
    { text: t('rc.photo.library'), onPress: () => onPhoto('library') },
    { text: t('rc.photo.cancel'), style: 'cancel' },
  ]);
  const send = () => {
    if (!draft.trim()) return;
    onSend(draft);
    setDraft('');
  };
  const kb = useKeyboardPad();
  return (
    <>
    <View ref={kb.ref} style={styles.footer}>
      <View style={styles.reply}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={t('rc.placeholder')}
          placeholderTextColor="#828282"
          style={styles.input}
          multiline
          maxLength={500}
          onSubmitEditing={send}
          blurOnSubmit
          returnKeyType="send"
          accessibilityLabel={t('rc.placeholder')}
        />
        {onPhoto && !draft.trim() ? (
          <Pressable onPress={photo} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('rc.photo.title')}>
            <Feather name="image" size={22} color="#333333" />
          </Pressable>
        ) : null}
        {draft.trim() ? (
          <Pressable onPress={send} hitSlop={8} style={styles.send} accessibilityRole="button" accessibilityLabel={t('rc.send')}>
            <SendIcon size={16} />
          </Pressable>
        ) : null}
      </View>
    </View>
    {kb.pad ? <View style={{ height: kb.pad }} /> : null}
    </>
  );
}

// Figma 05 / 04: Inter in the frame; the same sizes in Noto Sans Arabic in Arabic.
const T = {
  title: { size: 16, line: 22, weight: 600 },
  mode: { size: 14, line: 18, weight: 600 },
  bubble: { size: 16, line: 21, weight: 400 },
  input: { size: 14, line: 20, weight: 400 },
  small: { size: 12, line: 16, weight: 400 },
  action: { size: 14, line: 18, weight: 700 },
  listening: { size: 18, line: 22, weight: 500 },
  stop: { size: 16, line: 19, weight: 700 },
  face: { size: 14, line: 18, weight: 600 },
} satisfies Record<string, TextToken>;

const RAFIQ_BUBBLE = '#e9e9eb';
const HEADER_LINE = '#e6e6e6';
const INPUT_LINE = '#e0e0e0';
const LISTENING = '#a2cdff';

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface },
  flex: { flex: 1 },

  header: { flexDirection: 'row', alignItems: 'center', height: 69, paddingHorizontal: 16, gap: 8, borderBottomWidth: 0.5, borderBottomColor: HEADER_LINE },
  back: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 68, height: 59, marginLeft: -8, marginRight: -8 },
  title: { ...textStyle(T.title), color: '#000000' },
  bell: { padding: 8, borderRadius: 100, backgroundColor: '#3a9aff' },
  headerIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },

  modes: { flexDirection: 'row', gap: 8, marginLeft: 10, marginRight: 30, marginTop: 23 },
  mode: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 10 },
  modeOn: { backgroundColor: '#261cc1' },
  modeLabel: { ...textStyle(T.mode) },

  elders: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingTop: 10 },
  elderChip: { minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary, justifyContent: 'center' },
  elderChipOn: { backgroundColor: colors.primary },

  list: { paddingHorizontal: 14, paddingBottom: 16, gap: 18 },
  listHead: { paddingVertical: 12, gap: 4 },
  private: { ...textStyle(T.small), color: colors.textSecondary, textAlign: 'center' },
  typing: { color: colors.textSecondary, fontStyle: 'italic' },
  empty: { ...textStyle(T.bubble), color: colors.textSecondary, textAlign: 'center', padding: 24 },

  meRow: { alignItems: 'flex-end' },
  rafiqRow: { alignItems: 'flex-start', gap: 8 },
  rafiqLine: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '88%' },
  bubble: { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 18, maxWidth: '80%' },
  rafiqBubble: { backgroundColor: RAFIQ_BUBBLE, flexShrink: 1, maxWidth: '100%', borderTopLeftRadius: 4 },
  meBubble: { backgroundColor: '#261cc1', borderBottomRightRadius: 4 },
  bubbleText: { ...textStyle(T.bubble), color: '#151934' },
  rafiqLineCard: { maxWidth: '100%', alignSelf: 'stretch' },
  // Caregiver cards (187:1534): r16 p16 gap6, label Inter 600 12 #0d47a1, text 16 #151934.
  card: { borderRadius: 16, padding: 16, gap: 6 },
  cardFirst: { flex: 1, backgroundColor: '#eaf5f0' },
  cardRafiq: { flex: 1, backgroundColor: '#eaf4ff' },
  cardMe: { width: 302, maxWidth: '86%', backgroundColor: '#e8eaf6' },
  cardLabel: { ...textStyle(T.small), fontFamily: textStyle(T.face).fontFamily, color: '#0d47a1', textAlign: 'left' },
  cardText: { ...textStyle(T.bubble), color: '#151934', textAlign: 'left' },
  meText: { color: colors.textInverse },
  read: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },

  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  action: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actionPrimary: { backgroundColor: colors.primary },
  actionText: { ...textStyle(T.action), color: colors.primary },
  helpBtn: { backgroundColor: colors.alertCritical, borderColor: colors.alertCritical, alignSelf: 'stretch' },
  elderBtn: { minHeight: 64 },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, paddingHorizontal: 16, borderRadius: radius.button, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.lavender, justifyContent: 'center' },
  chipText: { ...textStyle(T.action), color: colors.primary },

  // A set width: a shrink-to-fit bubble measured the lines too narrow and clipped them (tablet, 2026-12-07).
  consent: { gap: 10, paddingVertical: 12, width: '96%', maxWidth: '96%' },
  consentTitle: { ...textStyle(T.mode), color: colors.primary },
  consentLine: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  rowRev: { flexDirection: 'row-reverse' },
  rtl: { writingDirection: 'rtl', textAlign: 'right' },
  consentIcon: { fontSize: 20, lineHeight: 24 },
  badge: { alignSelf: 'flex-start', backgroundColor: colors.primary, color: colors.textInverse, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 1, fontSize: 12, overflow: 'hidden', marginBottom: 2 },
  detailsBtn: { minHeight: 40, justifyContent: 'center' },
  link: { ...textStyle(T.action), color: colors.primary, textDecorationLine: 'underline' },
  detailsText: { ...textStyle(T.small), color: colors.textSecondary },
  consentErr: { ...textStyle(T.small), color: colors.alertCritical },

  moodTop: { marginTop: 69, marginLeft: 19, marginRight: 21, gap: 28 },
  moodTopAlone: { marginTop: 23 },   // the Voice / Chat switch above it is hidden
  moodTitle: { ...textStyle({ size: 20, line: 26, weight: 700 }), color: '#1a237e', marginLeft: 1, textAlign: 'left' },
  moodBox: { gap: 8 },
  faces: { flexDirection: 'row', gap: 8 },
  moodNote: { ...textStyle(T.small), color: colors.textSecondary, textAlign: 'left', maxWidth: 272 },
  face: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: '#e8eaf6', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 10 },
  faceLabel: { ...textStyle(T.face), color: '#1a237e', textAlign: 'center' },

  // Frame 187:1426: listening line 56 under the switch, orb 214 × 303, wave over the orb's foot, End pill 39 under.
  talk: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 56, paddingBottom: 16 },
  listening: { ...textStyle(T.listening), color: LISTENING, textAlign: 'center' },
  // The artwork is 214 × 303 with empty space under the shape: shown top-aligned and cut at 266,
  // so the wave still starts 39 under the shape as in the frame and the page fits above the field.
  orbWrap: { width: 214, height: 266, overflow: 'hidden' },
  talkText: { ...textStyle(T.bubble), color: '#151934', textAlign: 'center', marginTop: 16 },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 80, marginTop: -3 },
  bar: { width: 6, borderRadius: 3, backgroundColor: '#3a9aff' },
  // "End Conversation" #ef4444 r100 px24 gap8, 16 bold; 44 high for the touch target (frame 32).
  stop: { marginTop: 39, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#ef4444', borderRadius: 100, paddingHorizontal: 24, minHeight: 44 },
  readBig: { marginTop: 39, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#261cc1', borderRadius: 100, paddingHorizontal: 24, minHeight: 44 },
  stopText: { ...textStyle(T.stop), color: colors.textInverse },
  talkMood: { alignSelf: 'stretch', alignItems: 'center', gap: 12, marginTop: 20 },
  talkMoodTitle: { ...textStyle(T.action), color: colors.textPrimary },

  footer: { paddingHorizontal: 5, paddingTop: 8, paddingBottom: 12 },
  // "Reply" (187:3053): white r8, 1 px #e0e0e0, px16 py8, gap 16, icons inside on the right.
  reply: { minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: INPUT_LINE, backgroundColor: colors.surface, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 16 },
  input: { ...textStyle(T.input), flex: 1, color: colors.textPrimary, paddingVertical: 8, maxHeight: 120 },
  send: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#261cc1', alignItems: 'center', justifyContent: 'center' },
  photoBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: INPUT_LINE, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  photo: { width: 180, height: 180, borderRadius: 12, marginBottom: 6, backgroundColor: colors.surface },
});
