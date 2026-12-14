// Medicines — add a medicine with its times of day, see the current ones, stop one
// (step32i, founder 2026-11-04). For the elder (their own) and their primary
// caretaker (the elders they look after); everyone else is told who can. Each time
// becomes a daily reminder on the elder's phone (Taken / Not yet / Later), in the
// elder's time zone.
//
// Laid out to the Figma "Elder Medication management" frame (187:2767, Dec 2026):
// white back button and wordmark, "Medication schedule", the "N medicines · x of y
// confirmed today" badge, one information card per medicine with today's status
// (Taken at … / Next dose / Not due yet; also Due now, Not confirmed, Skipped) and
// "Edit reminder time", the "Draft reminder change" card (change a time, Remind me,
// Notify … if unconfirmed — step36a) and "Ask Dr. to review your schedule" (opens a
// message to the circle's doctor). Kept from before, not in the frame: the elder
// picker for caretakers, Stop, and the add-a-medicine form (now with "How to take it").
// The minutes shown are the server's (medicine_reminder_rules), never fixed text.
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Text';
import { Feather } from '@react-native-vector-icons/feather';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FieldCard, FieldEmpty, FieldScreen, RoleTabBar, SubHeader } from '@/components/dashboard';
import { FrameHeader } from '@/components/FrameHeader';
import { Button } from '@/components/Button';
import { Toggle } from '@/components/Toggle';
import { supabase } from '@/lib/supabase';
import { confirm } from '@/lib/confirm';
import { formatClock, isolate, t, tf } from '@/lib/i18n';
import {
  addMedicine, addTime, circleDoctor, elderIdsIManage, listMedicines, listTodayDoses, MAX_TIMES, type Medicine,
  needsServerUpdate, parseTime, reminderRules, setMedicineNotes, setMedicineSettings, setMedicineTime, stopMedicine,
} from '@/lib/medicines';
import { type Badge, DEFAULT_RULES, medicineBadges, notifyAfterMinutes, todaySummary } from '@/lib/medicineSchedule';
import { openConversationWith, sendInAppMessage } from '@/lib/messages';
import { useRouter } from '@/navigation/router';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { colors, fontFor, radius, space, touch } from '@/theme/tokens';

type Circle = { circle_id: string; elder_id: string; elder_name: string | null; is_elder: boolean };

const QUICK_TIMES = ['08:00', '14:00', '20:00'];

export default function Medicines() {
  const qc = useQueryClient();
  const router = useRouter();
  const me = useAuthStore((s) => s.user?.id);
  const isElder = bucketForRole(useAuthStore((s) => s.role)) === 'elder';

  const mine = useQuery({
    queryKey: ['medicine_elders', me, isElder],
    enabled: !!me,
    queryFn: () => elderIdsIManage(me!, isElder),
  });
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
    id,
    name: (circles.data ?? []).find((c) => c.elder_id === id)?.elder_name ?? '',
  })), [mine.data, circles.data]);
  const [picked, setPicked] = useState<string | undefined>();
  const elderId = picked ?? elders[0]?.id;
  const elderFirst = (elders.find((e) => e.id === elderId)?.name ?? '').trim().split(/\s+/)[0] ?? '';

  const meds = useQuery<Medicine[]>({
    queryKey: ['medicines', elderId],
    enabled: !!elderId,
    queryFn: () => listMedicines(elderId!),
  });
  const doses = useQuery({
    queryKey: ['medicine-doses-today', elderId],
    enabled: !!elderId,
    refetchInterval: 60_000,
    queryFn: () => listTodayDoses(elderId!),
  });
  const rules = useQuery({ queryKey: ['medicine-rules'], queryFn: reminderRules, staleTime: 3_600_000 });
  const doctor = useQuery({
    queryKey: ['medicine-doctor', elderId],
    enabled: !!elderId,
    queryFn: () => circleDoctor(elderId!),
  });

  const list = useMemo(() => meds.data ?? [], [meds.data]);
  const badges = useMemo(() => medicineBadges(list, doses.data ?? [], Date.now()), [list, doses.data]);
  const summary = useMemo(() => todaySummary(list, doses.data ?? []), [list, doses.data]);
  const r = rules.data ?? DEFAULT_RULES;

  // ── Add a medicine (step32i) ────────────────────────────────────────────
  const [name, setName] = useState('');
  const [dose, setDose] = useState('');
  const [notes, setNotes] = useState('');
  const [times, setTimes] = useState<string[]>([]);
  const [timeText, setTimeText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // ── Draft reminder change ───────────────────────────────────────────────
  const [editing, setEditing] = useState<string | null>(null);   // medicine title
  const [changingId, setChangingId] = useState<string | null>(null);
  const [newTime, setNewTime] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);
  const [editOk, setEditOk] = useState(false);      // editMsg is a success line, not an error
  const [notesBase, setNotesBase] = useState<string | null>(null);  // note as last saved here
  const note = (msg: string, ok: boolean) => { setEditMsg(msg); setEditOk(ok); };
  // A caregiver's changes are a draft until "Send reminder change to <elder>" (frame
  // 187:2866): applied together, then the elder is told in a message. The elder's own
  // changes apply at once (frame 187:2767).
  const [draft, setDraft] = useState<{ times: Record<string, string>; remindAgain?: boolean; notifyCaretaker?: boolean }>({ times: {} });
  const scroll = useRef<ScrollView>(null);
  const draftY = useRef(0);
  const current = list.find((m) => m.title === editing) ?? null;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['medicines', elderId] });
    void qc.invalidateQueries({ queryKey: ['medicine-doses-today', elderId] });
    void qc.invalidateQueries({ queryKey: ['elder-home-doses', elderId] });
  };

  const pushTime = (raw: string) => {
    const tt = parseTime(raw);
    if (!tt) {
      setError(t('meds.badTime'));
      return;
    }
    setError(null);
    setTimes((cur) => addTime(cur, tt));
    setTimeText('');
  };

  const save = async () => {
    setError(null);
    setSaved(null);
    if (!elderId) return;
    if (!name.trim()) return setError(t('meds.needName'));
    if (!times.length) return setError(t('meds.needTime'));
    setBusy(true);
    try {
      await addMedicine(elderId, name, dose, times, notes);
      setSaved(tf('meds.saved', { med: [name.trim(), dose.trim()].filter(Boolean).join(' ') }));
      setName('');
      setDose('');
      setNotes('');
      setTimes([]);
      refresh();
    } catch (e) {
      setError(needsServerUpdate(e) ? t('meds.needsUpdate') : t('meds.failed'));
    } finally {
      setBusy(false);
    }
  };

  const askStop = (m: Medicine) => confirm({
    title: tf('meds.stopTitle', { med: m.title }),
    message: t('meds.stopBody'),
    confirmLabel: t('meds.stop'),
    cancelLabel: t('link.cancel'),
    destructive: true,
    onConfirm: () => {
      void stopMedicine(m).then(() => {
        setEditing(null);
        refresh();
      }, () => setError(t('meds.failed')));
    },
  });

  const openEdit = (m: Medicine) => {
    setEditing(m.title);
    setChangingId(null);
    setNewTime('');
    setEditNotes(m.notes ?? '');
    setDraft({ times: {} });
    setNotesBase(null);
    setEditMsg(null);
    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, draftY.current - 16), animated: true }), 50);
  };
  const run = async (fn: () => Promise<void>) => {
    setEditBusy(true);
    setEditMsg(null);
    try {
      await fn();
      refresh();
      return true;
    } catch (e) {
      const code = (e as { code?: string })?.code;
      note(needsServerUpdate(e) ? t('meds.needsUpdate') : code === '23505' ? t('meds.timeTaken') : t('meds.failed'), false);
      return false;
    } finally {
      setEditBusy(false);
    }
  };
  const saveTime = async (id: string) => {
    const tt = parseTime(newTime);
    if (!tt) return note(t('meds.badTime'), false);
    if (!isElder) {
      setDraft((d) => ({ ...d, times: { ...d.times, [id]: tt } }));
      setChangingId(null);
      setNewTime('');
      setEditMsg(null);
      return;
    }
    if (await run(() => setMedicineTime(id, tt))) {
      setChangingId(null);
      setNewTime('');
    }
  };

  const remindNow = current ? draft.remindAgain ?? current.remindAgain ?? true : true;
  const notifyNow = current ? draft.notifyCaretaker ?? current.notifyCaretaker ?? true : true;
  const notesChanged = !!current && editNotes.trim() !== (notesBase ?? current.notes ?? '').trim();
  const hasDraft = !!current && (Object.keys(draft.times).length > 0 || draft.remindAgain !== undefined
    || draft.notifyCaretaker !== undefined || notesChanged);

  /** Apply the caregiver's draft, then tell the elder what changed in their reminders.
   *  Each part leaves the draft as soon as it is saved, so a retry after a failure sends
   *  only what is left; the elder is told about whatever did save. */
  const sendDraft = async () => {
    if (!current || !elderId || !hasDraft) return;
    const lines: string[] = [];
    let failed: unknown = null;
    setEditBusy(true);
    setEditMsg(null);
    try {
      for (const [id, tt] of Object.entries(draft.times)) {
        await setMedicineTime(id, tt);
        lines.push(tf('meds.msgTime', { old: formatClock(current.times[current.ids.indexOf(id)]), time: formatClock(tt) }));
        setDraft((d) => {
          const times = { ...d.times };
          delete times[id];
          return { ...d, times };
        });
      }
      if (draft.remindAgain !== undefined || draft.notifyCaretaker !== undefined) {
        await setMedicineSettings(current, { remindAgain: draft.remindAgain, notifyCaretaker: draft.notifyCaretaker });
        if (draft.remindAgain !== undefined) lines.push(t(draft.remindAgain ? 'meds.msgRemindOn' : 'meds.msgRemindOff'));
        setDraft((d) => ({ times: d.times }));
      }
      if (notesChanged) {
        await setMedicineNotes(current, editNotes);
        if (editNotes.trim()) lines.push(tf('meds.msgNotes', { notes: editNotes.trim() }));
        setNotesBase(editNotes.trim());
      }
    } catch (e) {
      failed = e;
    } finally {
      refresh();
      setEditBusy(false);
    }
    const failText = failed
      ? needsServerUpdate(failed) ? t('meds.needsUpdate')
        : (failed as { code?: string })?.code === '23505' ? t('meds.timeTaken')
        : lines.length ? t('meds.partFailed') : t('meds.failed')
      : null;
    // "Notify me" is the caregiver's own setting: nothing to tell the elder about it.
    if (!lines.length) return note(failText ?? t('meds.changeSaved'), !failText);
    try {
      await sendInAppMessage(elderId, tf('meds.msgIntro', { med: current.title }) + '\n' + lines.join('\n'));
      note(failText ?? tf('meds.changeSent', { name: elderFirst }), !failText);
    } catch {
      note(failText ?? tf('meds.changeNotSent', { name: elderFirst }), false);
    }
  };

  const askDoctor = async () => {
    const dr = doctor.data;
    if (!dr) return;
    const lines = list.map((m) => `• ${m.title} — ${m.times.map(formatClock).join(', ')}${m.notes ? ` (${m.notes})` : ''}`).join('\n');
    try {
      const id = await openConversationWith(dr.user_id);
      router.push({ pathname: '/messages/[id]', params: { id, draft: tf('meds.askDoctorMsg', { list: lines }) } });
    } catch {
      setError(t('meds.failed'));
    }
  };

  if (!me || mine.isLoading) {
    return (
      <FieldScreen>
        <SubHeader title={t('meds.title')} />
        <FieldEmpty text={t('common.loading')} />
      </FieldScreen>
    );
  }
  if (!elderId) {
    return (
      <FieldScreen>
        <SubHeader title={t('meds.title')} />
        <FieldEmpty text={t('meds.notAllowed')} />
      </FieldScreen>
    );
  }

  return (
    <FieldScreen>
      <ScrollView ref={scroll} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {/* The frame's "Reviewed by Dr. … · date" line: Salem has no review record, so it names
            the circle's doctor (true) and is left out without one. */}
        <FrameHeader title={t('meds.schedule')} subtitle={doctor.data?.name ? tf('meds.doctorLine', { name: isolate(doctor.data.name) }) : null} />

        <View style={styles.content}>
          {list.length > 0 ? (
            <View style={styles.countBadge}>
              <Text style={styles.countText}>
                {tf(list.length === 1 ? 'meds.summaryOne' : 'meds.summaryMany',
                  { n: list.length, taken: summary.taken, total: summary.total })}
              </Text>
            </View>
          ) : null}
          {elders.length > 1 ? (
            <View style={styles.row}>
              {elders.map((e) => (
                <Pressable key={e.id} onPress={() => { setPicked(e.id); setEditing(null); }}
                  style={[styles.chip, e.id === elderId && styles.chipOn]} accessibilityRole="button">
                  <Text style={[styles.chipText, e.id === elderId && styles.chipTextOn]}>{isolate(e.name || '—')}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {list.length === 0 && !meds.isLoading ? <FieldEmpty text={t('meds.none')} /> : null}
          {list.map((m, i) => (
            <View key={m.title} style={styles.card}>
              <StatusBadge badge={badges[i]} />
              <Text style={styles.medTitle}>{isolate(m.title)}</Text>
              <Text style={styles.medLine}>
                {m.times.map(formatClock).join(', ')}{m.notes ? ` · ${m.notes}` : ''}
              </Text>
              <Pressable onPress={() => openEdit(m)} hitSlop={4}
                style={({ pressed }) => [styles.action, pressed && { opacity: 0.9 }]}
                accessibilityRole="button" accessibilityLabel={`${t('meds.editTime')} · ${m.title}`}>
                <Text style={styles.actionText}>{t('meds.editTime')}</Text>
              </Pressable>
            </View>
          ))}

          {current ? (
            <View style={styles.card} onLayout={(e) => { draftY.current = e.nativeEvent.layout.y; }}>
              <Text style={styles.medTitle}>{t('meds.draftTitle')}</Text>
              <View style={styles.formField}>
                <Text style={styles.fieldLabel}>{isolate(current.title)} · {t('meds.daily')}</Text>
                {current.times.map((tt, k) => {
                  const id = current.ids[k];
                  const open = changingId === id;
                  return (
                    <View key={id} style={styles.timeBox}>
                      <View style={styles.timeBoxRow}>
                        <Text style={styles.timeValue}>
                          {draft.times[id]
                            ? tf('meds.everyDayFrom', { old: formatClock(tt), time: formatClock(draft.times[id]) })
                            : tf('meds.everyDay', { time: formatClock(tt) })}
                        </Text>
                        <Toggle value={open} label={`${t('meds.changeTime')} ${formatClock(tt)}`}
                          onChange={(on) => { setChangingId(on ? id : null); setNewTime(''); setEditMsg(null); }} />
                      </View>
                      {open ? (
                        <View style={styles.timeEdit}>
                          <TextInput value={newTime} onChangeText={setNewTime} placeholder={t('meds.newTime')}
                            keyboardType="numbers-and-punctuation" maxLength={5} onSubmitEditing={() => saveTime(id)}
                            style={[styles.input, styles.timeInput]} placeholderTextColor={colors.textSecondary} textAlign="left"
                            accessibilityLabel={t('meds.newTime')} />
                          <Pressable onPress={() => saveTime(id)} disabled={editBusy} style={styles.addTime} accessibilityRole="button">
                            <Text style={styles.addTimeText}>{t('meds.saveTime')}</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>

              <DetailRow
                on={remindNow}
                title={isElder ? t('meds.remindMe') : tf('meds.remindElder', { name: isolate(elderFirst) })}
                body={tf('meds.remindBody', { m: r.again_minutes, n: r.max_reminders })}
                icon="bell"
                disabled={editBusy}
                onChange={(v) => isElder
                  ? void run(() => setMedicineSettings(current, { remindAgain: v }))
                  : setDraft((d) => ({ ...d, remindAgain: v === (current.remindAgain ?? true) ? undefined : v }))}
              />
              <DetailRow
                on={notifyNow && r.notify_on}
                title={isElder ? t('meds.notifyMain') : t('meds.notifyMe')}
                body={tf('meds.notifyBody', { m: notifyAfterMinutes(r, remindNow) })}
                icon="alert-triangle"
                disabled={editBusy || !r.notify_on}
                onChange={(v) => isElder
                  ? void run(() => setMedicineSettings(current, { notifyCaretaker: v }))
                  : setDraft((d) => ({ ...d, notifyCaretaker: v === (current.notifyCaretaker ?? true) ? undefined : v }))}
              />

              {editMsg ? <Text style={editOk ? styles.saved : styles.error} accessibilityLiveRegion="polite">{editMsg}</Text> : null}
            </View>
          ) : null}

          {current && !isElder ? (
            <Pressable onPress={sendDraft} disabled={!hasDraft || editBusy}
              style={({ pressed }) => [styles.action, styles.send, (!hasDraft || editBusy) && styles.sendOff, pressed && { opacity: 0.9 }]}
              accessibilityRole="button" accessibilityState={{ disabled: !hasDraft || editBusy }}>
              <Text style={[styles.actionText, styles.sendText]}>{tf('meds.sendChange', { name: isolate(elderFirst) })}</Text>
            </Pressable>
          ) : null}

          {doctor.data && (meds.data?.length ?? 0) > 0 ? (
            <Pressable onPress={askDoctor} style={({ pressed }) => [styles.action, styles.askDr, pressed && { opacity: 0.9 }]}
              accessibilityRole="button">
              <Text style={styles.actionText}>{isElder ? t('meds.askDoctor') : t('meds.askDoctorFor')}</Text>
              <Feather name="message-circle" size={22} color={colors.navyInk} />
            </Pressable>
          ) : null}

          {/* Kept from before the redesign, out of the frame's draft card so that card, Send and
              Ask Dr sit as drawn: how to take it, stop the medicine, close. */}
          {current ? (
            <View style={styles.card}>
              <Text style={styles.fieldLabel}>{t('meds.notes')}</Text>
              <View style={styles.timeEdit}>
                <TextInput value={editNotes} onChangeText={setEditNotes} placeholder={t('meds.notesPh')} maxLength={80}
                  style={[styles.input, styles.timeInput]} placeholderTextColor={colors.textSecondary} textAlign="left"
                  accessibilityLabel={t('meds.notes')} />
                {isElder ? (
                  <Pressable onPress={() => { void run(() => setMedicineNotes(current, editNotes)); }} disabled={editBusy}
                    style={styles.addTime} accessibilityRole="button" accessibilityLabel={t('meds.saveNotes')}>
                    <Feather name="check" size={22} color={colors.navyInk} />
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.editActions}>
                <Pressable onPress={() => askStop(current)} style={[styles.action, styles.half]} accessibilityRole="button"
                  accessibilityLabel={tf('meds.stopTitle', { med: current.title })}>
                  <Text style={[styles.actionText, { color: colors.dangerInk }]}>{t('meds.stop')}</Text>
                </Pressable>
                <Pressable onPress={() => setEditing(null)} style={[styles.action, styles.half]} accessibilityRole="button">
                  <Text style={styles.actionText}>{t('meds.closeEdit')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          <FieldCard style={styles.form}>
            <Text style={styles.formTitle}>{t('meds.add')}</Text>
            <Text style={styles.label}>{t('meds.name')}</Text>
            <TextInput value={name} onChangeText={setName} placeholder={t('meds.namePh')} maxLength={80}
              style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />
            <Text style={styles.label}>{t('meds.dose')}</Text>
            <TextInput value={dose} onChangeText={setDose} placeholder={t('meds.dosePh')} maxLength={40}
              style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />
            <Text style={styles.label}>{t('meds.notes')}</Text>
            <TextInput value={notes} onChangeText={setNotes} placeholder={t('meds.notesPh')} maxLength={80}
              style={styles.input} placeholderTextColor={colors.textSecondary} textAlign="left" />

            <Text style={styles.label}>{tf('meds.times', { max: MAX_TIMES })}</Text>
            <View style={styles.row}>
              {times.map((tt) => (
                <Pressable key={tt} onPress={() => setTimes((cur) => cur.filter((x) => x !== tt))}
                  style={[styles.chip, styles.chipOn]} accessibilityRole="button"
                  accessibilityLabel={tf('meds.removeTime', { time: tt })}>
                  <Text style={[styles.chipText, styles.chipTextOn]}>{tt}  ✕</Text>
                </Pressable>
              ))}
              {QUICK_TIMES.filter((q) => !times.includes(q)).map((q) => (
                <Pressable key={q} onPress={() => pushTime(q)} style={styles.chip} accessibilityRole="button">
                  <Text style={styles.chipText}>+ {q}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.timeEdit}>
              <TextInput value={timeText} onChangeText={setTimeText} placeholder={t('meds.timePh')}
                keyboardType="numbers-and-punctuation" maxLength={5} onSubmitEditing={() => pushTime(timeText)}
                style={[styles.input, styles.timeInput]} placeholderTextColor={colors.textSecondary} textAlign="left" />
              <Pressable onPress={() => pushTime(timeText)} style={styles.addTime} accessibilityRole="button">
                <Text style={styles.addTimeText}>{t('meds.addTime')}</Text>
              </Pressable>
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}
            {saved ? <Text style={styles.saved}>{saved}</Text> : null}
            <Button label={t('meds.save')} onPress={save} loading={busy} />
            <Text style={styles.hint}>{t('meds.hint')}</Text>
          </FieldCard>
        </View>
      </ScrollView>
      {/* The frame's "Main navigation", Home open as drawn. */}
      <RoleTabBar active="home" />
    </FieldScreen>
  );
}

function StatusBadge({ badge }: { badge: Badge }) {
  const [bg, ink, text] = ((): [string, string, string] => {
    switch (badge.kind) {
      case 'taken': return [colors.mint, colors.mintInk, tf('meds.takenAt', { time: formatClock(badge.at) })];
      case 'next': return [colors.cardBadge, colors.slateInk, t('meds.nextDose')];
      case 'later': return [colors.cardBadge, colors.slateInk, t('meds.notDue')];
      case 'due': return [colors.periwinkle, colors.navyInk, tf('meds.dueNow', { time: formatClock(badge.at) })];
      case 'missed': return [colors.dangerSoft, colors.dangerInk, tf('meds.missedAt', { time: formatClock(badge.at) })];
      case 'skipped': return [colors.cardBadge, colors.slateInk, t('meds.skippedToday')];
      default: return [colors.cardBadge, colors.slateInk, t('meds.notDue')];
    }
  })();
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: ink }]}>{text}</Text>
    </View>
  );
}

function DetailRow({ on, title, body, icon, disabled, onChange }: {
  on: boolean; title: string; body: string; icon: 'bell' | 'alert-triangle'; disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.detailRow}>
      <Toggle value={on} onChange={onChange} label={title} disabled={disabled} />
      <View style={styles.detail}>
        <Text style={styles.detailTitle}>{title}</Text>
        <Text style={styles.detailBody}>{body}</Text>
      </View>
      <View style={styles.symbol}>
        <Feather name={icon} size={20} color={colors.navyInk} />
      </View>
    </View>
  );
}

// Frame values: content x 18, 335 wide, 18 apart. "Information card" white, radius 16,
// padding 20, gap 12. Status badge 12/19 semibold, radius pill, 12 × 4. Titles #151934
// 20/33 bold, lines #4c5671 15/25. Actions #e8eaf6 min 60, radius 16, #1a237e 17 semibold.
// Draft card: form field gap 7, time box border #e3e5ee radius 14 min 58; detail rows
// min 60, gap 14, title 17 semibold, text 13, symbol 40.
const styles = StyleSheet.create({
  page: { paddingBottom: space.xxl },
  content: { paddingLeft: 18, paddingRight: 40, paddingTop: 6, gap: 18 },
  countBadge: {
    alignSelf: 'flex-start', backgroundColor: colors.periwinkle, borderRadius: radius.pill,
    paddingHorizontal: 12, paddingVertical: 4,
  },
  countText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19, color: colors.navyInk },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  chip: {
    minHeight: 44, paddingHorizontal: space.m, borderRadius: radius.pill, justifyContent: 'center',
    backgroundColor: colors.periwinkle,
  },
  chipOn: { backgroundColor: colors.navyInk },
  chipText: { fontFamily: fontFor(600), fontSize: 15, color: colors.navyInk },
  chipTextOn: { color: colors.textInverse },
  card: { backgroundColor: colors.surface, borderRadius: radius.notice, padding: 20, gap: 12 },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 },
  badgeText: { fontFamily: fontFor(600), fontSize: 12, lineHeight: 19 },
  medTitle: { fontFamily: fontFor(700), fontSize: 20, lineHeight: 33, color: colors.cardInk, textAlign: 'left' },
  medLine: { fontFamily: fontFor(400), fontSize: 15, lineHeight: 25, color: colors.slateInk, textAlign: 'left' },
  action: {
    minHeight: 60, borderRadius: radius.notice, backgroundColor: colors.periwinkle,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10,
  },
  actionText: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 27, color: colors.navyInk, textAlign: 'center' },
  send: { backgroundColor: colors.navyInk },
  sendOff: { opacity: 0.45 },
  sendText: { color: colors.textInverse },
  askDr: { flexDirection: 'row', gap: 10 },
  formField: { gap: 7 },
  fieldLabel: { fontFamily: fontFor(600), fontSize: 14, lineHeight: 23, color: colors.cardInk, textAlign: 'left' },
  timeBox: {
    minHeight: 58, borderRadius: 14, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.surface,
    paddingHorizontal: 16, paddingVertical: 10, gap: 10, justifyContent: 'center',
  },
  timeBoxRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  timeValue: { flex: 1, fontFamily: fontFor(400), fontSize: 16, lineHeight: 26, color: colors.cardInk, textAlign: 'left' },
  timeEdit: { flexDirection: 'row', gap: space.s, alignItems: 'center' },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60 },
  detail: { flex: 1, gap: 2 },
  detailTitle: { fontFamily: fontFor(600), fontSize: 17, lineHeight: 28, color: colors.cardInk, textAlign: 'left' },
  detailBody: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.slateInk, textAlign: 'left' },
  symbol: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.periwinkle, alignItems: 'center', justifyContent: 'center' },
  editActions: { flexDirection: 'row', gap: space.s },
  half: { flex: 1 },
  form: { borderRadius: radius.notice, padding: 20, gap: space.s },
  formTitle: { fontFamily: fontFor(700), fontSize: 20, lineHeight: 33, color: colors.cardInk, textAlign: 'left' },
  label: { fontFamily: fontFor(600), fontSize: 14, lineHeight: 23, color: colors.cardInk, textAlign: 'left', marginTop: space.s },
  input: {
    minHeight: touch.elderMin, backgroundColor: colors.surface, borderRadius: 14,
    borderWidth: 1, borderColor: colors.inputBorder,
    paddingHorizontal: space.m, paddingVertical: 10,
    fontFamily: fontFor(400), fontSize: 16, color: colors.cardInk,
  },
  timeInput: { flex: 1, minWidth: 0 },
  addTime: {
    minHeight: touch.elderMin, paddingHorizontal: space.l, borderRadius: radius.m, justifyContent: 'center',
    alignItems: 'center', backgroundColor: colors.periwinkle,
  },
  addTimeText: { fontFamily: fontFor(600), fontSize: 17, color: colors.navyInk },
  error: { fontFamily: fontFor(400), fontSize: 15, color: colors.alertCritical, textAlign: 'left' },
  saved: { fontFamily: fontFor(400), fontSize: 15, color: colors.mintInk, textAlign: 'left' },
  hint: { fontFamily: fontFor(400), fontSize: 13, lineHeight: 21, color: colors.slateInk, textAlign: 'left' },
});
