// The chat's state on the phone, kept on this phone (AsyncStorage, per signed-in user).
// Caregivers never see it (founder, 4g). What reaches the server: the mood from the
// three faces, a "crisis happened" alert with no words, an "elder talked to Rafiq"
// marker, and the answers to medicine doses (reminder_event_respond).
//
// Model chat (llmOn: an elder who said yes on /rafiq-consent, test accounts only): the
// elder's typed text also goes to rafiq-chat, which answers with the model and keeps
// a copy in the elder's own account (rafiq_messages, elder-only). Any failure falls
// back to the built-in reply below, so Rafiq always answers.
//
// Caregivers (step34d): with both consents, typed questions go to rafiq-family-chat
// (askModel), the elder's medicines and readings only. Same fallback.
//
// Rafiq's actions (step34e): a reply may ask yes / no (confirm → two buttons) or offer
// names (choices → chips); a tap sends that word as the person's message. Rafiq's own
// messages written on the server — check-ins, plan follow-ups and a caregiver's message
// (kind 'relay') — are pulled into the elder's chat (open, every minute, back to the app).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { type ChatConfig, DEFAULT_CONFIG, type HelpNumber, type Lang, LINES, type Lines } from './lines';
import { dropCleared } from './cleared';
import { type RafiqAnswer, askRafiq, askRafiqPhoto } from './llm';

type AskPhoto = (photo: { uri: string; mimeType?: string }) => Promise<RafiqAnswer>;
import {
  type ChatContext, type Chip, classify, dueProactive, type Intent, line, mergeConfig, mergeLines, reply, type ServerLine,
} from './engine';

export type StoredMsg = {
  id: string;
  from: 'rafiq' | 'me';
  text: string;
  at: number;
  chips?: Chip[];
  mood?: boolean;
  moodPicked?: 1 | 2 | 3;
  help?: HelpNumber[];
  dose?: { eventId: number; med: string; answered?: 'done' | 'snoozed' };
  /** Rafiq asks yes / no (step34e); id = the draft the Yes button confirms */
  confirm?: { id?: string; answered?: 'yes' | 'no' };
  /** names to pick from (step34e); cleared once one is picked */
  choices?: string[];
  /** a message Rafiq wrote on the server (rafiq_messages id) */
  srvId?: string;
  /** D2: the photo the elder sent (a local file; may be gone after the phone clears its cache) */
  imageUri?: string;
};
type Store = {
  msgs: StoredMsg[]; day: string; sent: string[];
  /** server messages already pulled up to (created_at); unset = start from now */
  srvAt?: string;
  /** last server check-in / follow-up seen (ms): the phone's own check-ins then stop */
  srvCheckinAt?: number;
};
const SERVER_KINDS = ['checkin', 'followup', 'relay'];
const SERVER_CHECKINS_ACTIVE_MS = 3 * 24 * 3600_000;

const KEEP = 200;
const SETUP_KEY = 'rafiq_chat_setup_v1';
const storeKey = (userId: string) => `rafiq_chat_v1:${userId}`;

export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Settings and lines: the server's, else the last ones this phone saw, else built in.
 *  Never fails — Rafiq always has something to say. */
export function useChatSetup() {
  return useQuery<{ cfg: ChatConfig; lines: Lines }>({
    queryKey: ['rafiq_chat_setup'],
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const [c, l] = await Promise.all([
        supabase.from('app_config').select('value').eq('key', 'rafiq_chat').maybeSingle(),
        supabase.from('rafiq_lines').select('category, lang, text, active').eq('active', true).limit(2000),
      ]);
      if (!c.error && !l.error) {
        const raw = { cfg: c.data?.value ?? null, lines: (l.data ?? []) as ServerLine[] };
        await AsyncStorage.setItem(SETUP_KEY, JSON.stringify(raw)).catch(() => {});
        return { cfg: mergeConfig(raw.cfg), lines: mergeLines(raw.lines) };
      }
      const cached = await AsyncStorage.getItem(SETUP_KEY).catch(() => null);
      if (cached) {
        try {
          const raw = JSON.parse(cached) as { cfg: unknown; lines: ServerLine[] };
          return { cfg: mergeConfig(raw.cfg), lines: mergeLines(raw.lines) };
        } catch { /* fall through */ }
      }
      return { cfg: DEFAULT_CONFIG, lines: LINES };
    },
  });
}

export type ChatActions = {
  msgs: StoredMsg[];
  loaded: boolean;
  /** Rafiq is writing (a model reply is on its way) */
  typing: boolean;
  send: (text: string, confirmId?: string) => void;
  /** D2: a photo for Rafiq (elders with model chat on; caregivers with askPhoto, step34g) */
  sendPhoto: (photo: { uri: string; mimeType?: string }, label: string, failed: string) => void;
  ask: (intent: Intent, label: string) => void;
  askMood: (label: string) => void;
  answerDose: (msgId: string, status: 'done' | 'snoozed') => void;
  pickMood: (msgId: string, mood: 1 | 2 | 3) => void;
  /** step34e: the yes / no buttons under an action question */
  answerConfirm: (msgId: string, yes: boolean) => void;
  /** step34e: a name chip */
  pickChoice: (msgId: string, choice: string) => void;
};

/**
 * @param userId   the signed-in user (the chat belongs to them)
 * @param subject  the elder the data is about (the user, for an elder)
 * @param ctx      Rafiq's facts right now; null while loading
 * @param llmOn    typed messages go to the model
 * @param askModel how (elder: rafiq-chat, the default; caregiver: rafiq-family-chat)
 * @param askPhoto caregiver photos (rafiq-family-chat, step34g); elders use rafiq-chat
 */
export function useRafiqChat(userId: string | undefined, subject: string | undefined, ctx: ChatContext | null, llmOn = false,
  askModel?: (text: string, confirmId?: string) => Promise<RafiqAnswer>, askPhoto?: AskPhoto): ChatActions {
  const qc = useQueryClient();
  const setup = useChatSetup();
  const cfg = setup.data?.cfg ?? DEFAULT_CONFIG;
  const lines = setup.data?.lines ?? LINES;
  const [store, setStore] = useState<Store | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const lastTouch = useRef(0);
  const [typing, setTyping] = useState(false);
  const llmRef = useRef(llmOn);
  llmRef.current = llmOn;
  const askRef = useRef(askModel);
  askRef.current = askModel;
  const askPhotoRef = useRef(askPhoto);
  askPhotoRef.current = askPhoto;

  // Load this user's chat from the phone.
  useEffect(() => {
    if (!userId) return;
    let live = true;
    AsyncStorage.getItem(storeKey(userId)).catch(() => null).then((raw) => {
      if (!live) return;
      let s: Store = { msgs: [], day: localDay(), sent: [] };
      try {
        if (raw) s = JSON.parse(raw) as Store;
      } catch { /* a broken copy starts fresh */ }
      setStore(s);
    });
    return () => { live = false; };
  }, [userId]);

  // Deleted on the server: drop this phone's copy (again if the mark arrives while the chat is open).
  const clearedAt = useAuthStore((s) => (s.user?.id === userId ? (s.user?.user_metadata as { rafiq_chat_cleared_at?: string } | undefined)?.rafiq_chat_cleared_at : undefined));
  const storeLoaded = !!store;
  useEffect(() => {
    if (storeLoaded) setStore((s) => s && dropCleared(s, clearedAt));
  }, [clearedAt, storeLoaded]);

  // Save on every change.
  useEffect(() => {
    if (userId && store) void AsyncStorage.setItem(storeKey(userId), JSON.stringify(store)).catch(() => {});
  }, [userId, store]);

  const append = useCallback((...msgs: Omit<StoredMsg, 'id' | 'at'>[]) => {
    setStore((s) => s && { ...s, msgs: [...s.msgs, ...msgs.map((m, i) => ({ ...m, id: newId(), at: Date.now() + i }))].slice(-KEEP) });
  }, []);
  const patch = useCallback((id: string, p: Partial<StoredMsg>) => {
    setStore((s) => s && { ...s, msgs: s.msgs.map((m) => (m.id === id ? { ...m, ...p } : m)) });
  }, []);

  const lang: Lang = ctx?.lang ?? 'en';
  const L = useCallback((cat: string, vars: Record<string, string | number> = {}) =>
    line(lines, cat, lang, { me: ctxRef.current?.me ?? '', name: ctxRef.current?.name ?? '', ...vars }), [lines, lang]);

  const touch = useCallback(() => {
    if (ctxRef.current?.role !== 'elder' || Date.now() - lastTouch.current < 10 * 60_000) return;
    lastTouch.current = Date.now();
    void supabase.rpc('rafiq_touch');
  }, []);

  const crisis = useCallback(() => {
    // Caregivers learn that it happened, never the words. If the crisis function is
    // not on the server yet, an SOS still reaches the family.
    void supabase.rpc('raise_crisis_alert').then(({ error }) => {
      if (error) void supabase.rpc('raise_sos', { p_note: 'rafiq_chat' });
    });
  }, []);

  const answer = useCallback((intent: Intent) => {
    const c = ctxRef.current;
    if (!c) return;
    const r = reply(intent, c, lines, cfg);
    append({ from: 'rafiq', text: r.text, chips: r.chips, mood: r.mood, help: r.help });
    if (r.crisis) crisis();
  }, [append, cfg, crisis, lines]);

  const send = useCallback((text: string, confirmId?: string) => {
    const t = text.trim();
    if (!t) return;
    append({ from: 'me', text: t });
    const ask = askRef.current ?? (ctxRef.current?.role === 'elder' ? askRafiq : null);
    if (!llmRef.current || !ask) {
      touch();
      answer(classify(t, cfg.crisis_words));
      return;
    }
    // Model chat: the server marks the touch, runs the crisis checks (and raises the
    // alert itself, elders only), the model and the safety filter.
    setTyping(true);
    void ask(t, confirmId).then((a) => {
      setTyping(false);
      if (a.ok) {
        append({
          from: 'rafiq', text: a.reply, help: a.urgent ? cfg.help_numbers : undefined, chips: a.urgent ? ['call'] : undefined,
          confirm: a.confirm ? { id: a.actionId } : undefined, choices: a.choices,
        });
        if (a.medicineAdded) {
          void qc.invalidateQueries({ queryKey: ['medicines', subject] });
          void qc.invalidateQueries({ queryKey: ['elder-home-doses', subject] });
        }
      } else if (a.reason === 'daily_limit') {
        append({ from: 'rafiq', text: a.reply, chips: ['meds', 'readings'] });
      } else {
        touch();
        answer(classify(t, cfg.crisis_words));   // offline / server trouble: the built-in reply
      }
    });
  }, [answer, append, cfg.crisis_words, cfg.help_numbers, qc, subject, touch]);

  /** D2: a photo for Rafiq (elders, model chat on). Any failure → a plain "couldn't send it" line:
   *  never the built-in replies, which would answer a photo as if it were words. */
  const sendPhoto = useCallback((photo: { uri: string; mimeType?: string }, label: string, failed: string) => {
    const viaFamily = askPhotoRef.current;
    if (!userId || !llmRef.current || (ctxRef.current?.role !== 'elder' && !viaFamily)) return;
    append({ from: 'me', text: label, imageUri: photo.uri });
    setTyping(true);
    void (ctxRef.current?.role === 'elder' || !viaFamily ? askRafiqPhoto(userId, photo) : viaFamily(photo)).then((a) => {
      setTyping(false);
      if (a.ok) {
        // step35a: a medical paper's reading may end with "add X to the health history?" (Yes / No)
        append({
          from: 'rafiq', text: a.reply, help: a.urgent ? cfg.help_numbers : undefined, chips: a.urgent ? ['call'] : undefined,
          confirm: a.confirm ? { id: a.actionId } : undefined,
        });
      } else {
        append({ from: 'rafiq', text: a.reason === 'daily_limit' ? a.reply : failed });
      }
    });
  }, [append, cfg.help_numbers, userId]);

  const answerConfirm = useCallback((msgId: string, yes: boolean) => {
    const m = store?.msgs.find((x) => x.id === msgId);
    if (!m?.confirm || m.confirm.answered) return;
    patch(msgId, { confirm: { ...m.confirm, answered: yes ? 'yes' : 'no' } });
    // The Yes button names the exact draft it confirms; a typed yes is checked more strictly.
    // In the read-back's language, not the app's (an Arabic read-back got an English "Yes").
    const ar = confirmLang(m.text, lang) === 'ar';
    send(ar ? (yes ? 'أيوه' : 'لا') : (yes ? 'Yes' : 'No'), yes ? m.confirm.id : undefined);
  }, [lang, patch, send, store?.msgs]);

  const pickChoice = useCallback((msgId: string, choice: string) => {
    patch(msgId, { choices: undefined });
    send(choice);
  }, [patch, send]);

  // Rafiq's messages written on the server (elder, model chat on): pulled, never twice.
  const pulling = useRef(false);
  const role0 = ctx?.role;
  const pull = useCallback(async () => {
    if (!userId || role0 !== 'elder' || !llmRef.current || pulling.current) return;
    const since = store?.srvAt;
    if (!store) return;
    if (!since) { setStore((s) => s && { ...s, srvAt: new Date().toISOString() }); return; }
    pulling.current = true;
    try {
      const { data, error } = await supabase.from('rafiq_messages').select('id, text, kind, created_at')
        .eq('elder_id', userId).eq('role', 'rafiq').in('kind', SERVER_KINDS).gt('created_at', since)
        .order('created_at', { ascending: true }).limit(20);
      if (error || !data?.length) return;
      const rows = data as { id: string; text: string; kind: string; created_at: string }[];
      setStore((s) => {
        if (!s) return s;
        const have = new Set(s.msgs.map((m) => m.srvId).filter(Boolean));
        const fresh = rows.filter((r) => !have.has(r.id) && r.text.trim());
        const checkin = rows.some((r) => r.kind !== 'relay');
        return {
          ...s,
          msgs: [...s.msgs, ...fresh.map((r, i) => ({ id: newId(), at: Date.now() + i, from: 'rafiq' as const, text: r.text, srvId: r.id }))].slice(-KEEP),
          srvAt: rows[rows.length - 1].created_at,
          srvCheckinAt: checkin ? Date.now() : s.srvCheckinAt,
        };
      });
    } finally { pulling.current = false; }
  }, [role0, store, userId]);
  const pullRef = useRef(pull);
  pullRef.current = pull;
  const storeReady = !!store;
  useEffect(() => {
    if (!storeReady || role0 !== 'elder' || !llmOn) return;
    void pullRef.current();
    const id = setInterval(() => void pullRef.current(), 60_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void pullRef.current(); });
    return () => { clearInterval(id); sub.remove(); };
  }, [storeReady, role0, llmOn, store?.srvAt]);

  const ask = useCallback((intent: Intent, label: string) => {
    append({ from: 'me', text: label });
    touch();
    answer(intent);
  }, [answer, append, touch]);

  const askMood = useCallback((label: string) => {
    append({ from: 'me', text: label }, { from: 'rafiq', text: L('mood_ask'), mood: true });
    touch();
  }, [L, append, touch]);

  const answerDose = useCallback((msgId: string, status: 'done' | 'snoozed') => {
    const m = store?.msgs.find((x) => x.id === msgId);
    if (!m?.dose || m.dose.answered) return;
    const dose = m.dose;
    touch();
    const call = status === 'snoozed'
      ? supabase.rpc('reminder_snooze', { p_event_id: dose.eventId, p_kind: 'later' })
      : supabase.rpc('reminder_event_respond', { p_event_id: dose.eventId, p_status: status, p_notes: null });
    void call
      .then(({ error }) => {
        if (error) {
          append({ from: 'rafiq', text: L('reminder_failed') });
          return;
        }
        patch(msgId, { dose: { ...dose, answered: status } });
        append({ from: 'rafiq', text: L(status === 'done' ? 'reminder_taken' : 'reminder_snoozed', { med: dose.med }) });
        void qc.invalidateQueries({ queryKey: ['elder-home-doses', subject] });
      });
  }, [L, append, patch, qc, store?.msgs, subject, touch]);

  const pickMood = useCallback((msgId: string, mood: 1 | 2 | 3) => {
    patch(msgId, { moodPicked: mood });
    touch();
    const text = L(mood === 3 ? 'mood_good' : mood === 2 ? 'mood_okay' : 'mood_low');
    void supabase.rpc('record_mood', { p_mood: mood, p_day: localDay() }).then(({ error }) => {
      append({
        from: 'rafiq',
        text: error ? `${text} ${L('reminder_failed')}` : text,
        chips: mood === 1 ? ['call', 'meds', 'readings'] : ['meds', 'readings'],
      });
    });
  }, [L, append, patch, touch]);

  // A first hello, and what Rafiq says first when the elder opens the chat.
  const doses = ctx?.doses;
  const role = ctx?.role;
  useEffect(() => {
    if (!store || !ctx || !setup.isFetched) return;
    const today = localDay();
    const sent = store.day === today ? store.sent : [];
    const out: Omit<StoredMsg, 'id' | 'at'>[] = [];
    const keys: string[] = [];
    if (!store.msgs.length) {
      const r = reply('greeting', ctx, lines, cfg);
      out.push({ from: 'rafiq', text: r.text, chips: r.chips });
    }
    if (role === 'elder' && doses) {
      const now = new Date();
      const lastMine = [...store.msgs].reverse().find((m) => m.from === 'me')?.at ?? null;
      // The server's check-ins replace the phone's own while they are coming (step34e).
      const serverCheckins = llmRef.current && !!store.srvCheckinAt && now.getTime() - store.srvCheckinAt < SERVER_CHECKINS_ACTIVE_MS;
      for (const p of dueProactive(doses, now.getHours() * 60 + now.getMinutes(), sent, lastMine, now.getTime(), cfg)) {
        if (p.kind === 'checkin' && serverCheckins) continue;
        keys.push(p.key);
        if (p.kind === 'dose') {
          out.push({
            from: 'rafiq',
            text: L('reminder_dose', { med: p.dose.title, time: ctx.fmtTime(p.dose.at) }),
            dose: { eventId: p.dose.id, med: p.dose.title },
          });
        } else {
          out.push({ from: 'rafiq', text: L(p.part === 'morning' ? 'checkin_morning' : 'checkin_evening'), mood: true });
        }
      }
    }
    if (!out.length && store.day === today) return;
    setStore((s) => s && {
      ...s,
      msgs: [...s.msgs, ...out.map((m, i) => ({ ...m, id: newId(), at: Date.now() + i }))].slice(-KEEP),
      day: today,
      sent: [...sent, ...keys],
    });
    // Runs when the data arrives or changes; the sent keys stop repeats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store?.day, store?.sent.length, store?.msgs.length === 0, doses, role, setup.isFetched]);

  return useMemo(() => ({
    msgs: store?.msgs ?? [], loaded: !!store, typing, send, sendPhoto, ask, askMood, answerDose, pickMood, answerConfirm, pickChoice,
  }), [answerConfirm, answerDose, ask, askMood, pickChoice, pickMood, send, sendPhoto, store, typing]);
}

/** The language of a read-back, for its Yes/No: Arabic letters mean Arabic. */
export function confirmLang(text: string, fallback: 'ar' | 'en'): 'ar' | 'en' {
  return /[\u0600-\u06FF]/.test(text) ? 'ar' : /[A-Za-z]/.test(text) ? 'en' : fallback;
}
