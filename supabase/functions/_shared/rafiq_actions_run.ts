// Runs Rafiq's actions (step34e) against the database. Pure parts and the wording are in
// rafiq_actions.ts. Called by rafiq-chat (elder) and rafiq-family-chat (caregiver) after
// the crisis checks and the quota, before the chat model. Returns null when the message
// isn't an action (the normal chat answers it).
//
// A yes runs the action only when it is clearly a yes to THIS read-back: the Yes button
// (it sends the draft's id), or a typed yes within CONFIRM_MINUTES while the read-back is
// still Rafiq's latest message. Otherwise Rafiq shows the read-back again. The draft is
// claimed atomically first (open → done), so a double tap can't add a medicine twice.
//
// Writes only:
//   rafiq_actions                     the draft (server only), cleared when done/cancelled
//   add_medicine(...)                 with the ELDER's own sign-in (deps.user), never service
//   messages (+ conversation)         as the ELDER, with the elder's sign-in
//   rafiq_messages kind 'relay'       the caregiver's words for the elder (service)
//   notify-fanout                     primary caretaker (medicine), the member (message),
//                                     the elder (relay). Generic texts; source_kind 'rafiq'.
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { Gender, Lang } from './crisis.ts';
import {
  type ActionKind, type ActionReply, type Contact, type Draft, CONFIRM_MINUTES, DRAFT_MINUTES, ELDER_ACTION_PROMPT, FAMILY_ACTION_PROMPT, MEDS_PER_DAY,
  RELAYS_PER_DAY, VIA_RAFIQ, actionMessages, askText, asksAddMedicine, asksMessageElder, asksMessageMember, cancelText, doneText, failText, limitText,
  maskContacts, medicinePush, merge, messagePush, nextAsk, onlyFamily, parseAction, pickContact, relayPush, relayText, unmaskContacts, yesNo,
} from './rafiq_actions.ts';
import { shareAsk, shareFailed, shareReply } from './rafiq_ate.ts';

type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };
export type ActionDeps = {
  svc: SupabaseClient;
  /** the caller's own sign-in (RLS applies) */
  user: SupabaseClient;
  /** JSON-mode model call; null when every model failed */
  extract: (messages: ChatMsg[]) => Promise<string | null>;
  push: (body: Record<string, unknown>) => Promise<void>;
  /** the provider of Rafiq's latest saved message in this chat ('action' = a read-back) */
  lastRafiq: () => Promise<string | null>;
  now?: Date;
};
export type ActionResult = ActionReply & { done?: ActionKind; medicine_added?: boolean; status: string; action_id?: string; source?: string | null };

type Row = { id: string; elder_id: string; kind: ActionKind; draft: Draft & { asked_at?: string }; expires_at: string };
type Tpl = { lang: Lang; g: Gender; contacts: Contact[]; elderFirst: string };

const cairoNow = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit' });

async function openDraft(svc: SupabaseClient, author: string, now: Date): Promise<Row | null> {
  const { data } = await svc.from('rafiq_actions').select('id, elder_id, kind, draft, expires_at').eq('author_id', author).eq('status', 'open').maybeSingle();
  if (!data) return null;
  if (new Date(data.expires_at).getTime() < now.getTime()) {
    await close(svc, data.id, 'expired');
    return null;
  }
  return data as Row;
}
async function close(svc: SupabaseClient, id: string, status: 'done' | 'cancelled' | 'expired') {
  // The person's words are not kept once the action is over.
  await svc.from('rafiq_actions').update({ status, draft: {}, updated_at: new Date().toISOString() }).eq('id', id);
}
/** open → done in one statement; false if someone (a double tap) got there first. */
async function claim(svc: SupabaseClient, id: string): Promise<boolean> {
  const { data } = await svc.from('rafiq_actions').update({ status: 'done', draft: {}, updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'open').select('id');
  return Array.isArray(data) && data.length === 1;
}
async function save(svc: SupabaseClient, row: Row | null, author: string, elder: string, kind: ActionKind, d: Draft, now: Date): Promise<string | null> {
  const expires = new Date(now.getTime() + DRAFT_MINUTES * 60_000).toISOString();
  if (row) {
    await svc.from('rafiq_actions').update({ draft: d, expires_at: expires, updated_at: now.toISOString() }).eq('id', row.id);
    return row.id;
  }
  const { data } = await svc.from('rafiq_actions').insert({ author_id: author, elder_id: elder, kind, draft: d, expires_at: expires }).select('id').single();
  return (data as { id?: string } | null)?.id ?? null;
}
async function doneToday(svc: SupabaseClient, author: string, kinds: ActionKind[], now: Date): Promise<number> {
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const { count } = await svc.from('rafiq_actions').select('id', { count: 'exact', head: true })
    .eq('author_id', author).eq('status', 'done').in('kind', kinds).gte('created_at', since);
  return count ?? 0;
}

/** Is this yes really a yes to the read-back? */
async function confirmed(deps: ActionDeps, row: Row, text: string, confirmId: string | null | undefined, now: Date): Promise<'run' | 'reask' | 'no' | 'other'> {
  if (row.draft.asked !== 'confirm') return yesNo(text) === 'no' ? 'no' : yesNo(text) === 'yes' ? 'reask' : 'other';
  if (confirmId) return confirmId === row.id ? 'run' : 'reask';      // an old button
  const yn = yesNo(text);
  if (yn !== 'yes') return yn;
  const fresh = !!row.draft.asked_at && now.getTime() - new Date(row.draft.asked_at).getTime() < CONFIRM_MINUTES * 60_000;
  // 'paper_offer' (step35a): Rafiq's reading of a medical paper that ends with "add X to the history?"
  const last = await deps.lastRafiq();
  return fresh && (last === 'action' || last === 'paper_offer' || last === 'plan_offer' || last === 'ate_ask') ? 'run' : 'reask';
}

const first = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0] ?? '';

/** The elder's circle members (message_contacts, with the elder's sign-in). */
export async function elderContacts(user: SupabaseClient, elder: string): Promise<Contact[]> {
  const { data } = await user.rpc('message_contacts');
  const seen = new Set<string>();
  return ((data ?? []) as { user_id: string; display_name: string | null; relation: string; elder_id: string }[])
    .filter((c) => c.elder_id === elder && c.user_id !== elder && !seen.has(c.user_id) && seen.add(c.user_id))
    .map((c) => ({ user_id: c.user_id, name: first(c.display_name), relation: c.relation }));
}

async function read(deps: ActionDeps, prompt: string, text: string, row: Row | null, contacts: Contact[], elderFirst: string, kinds: ActionKind[], now: Date) {
  const people = contacts.map((c, i) => `<c${i + 1}> (${c.relation})`);
  const masked = maskContacts(text, contacts, elderFirst);
  const draft = row ? { kind: row.kind, d: { ...row.draft, message: row.draft.message ? maskContacts(row.draft.message, contacts, elderFirst) : null } } : null;
  const raw = await deps.extract(actionMessages(prompt, masked, draft, people, cairoNow(now)));
  if (raw === null) return 'failed' as const;
  const e = parseAction(raw, kinds);
  return { ...e, message: e.message ? unmaskContacts(e.message, contacts, elderFirst) : null };
}

async function ask(svc: SupabaseClient, row: Row | null, author: string, elder: string, kind: ActionKind, d: Draft, o: Tpl, now: Date): Promise<ActionResult> {
  const asked = nextAsk(kind, d);
  const { asked_at: _old, ...rest } = d as Draft & { asked_at?: string };
  const id = await save(svc, row, author, elder, kind, { ...rest, asked, lang: o.lang, ...(asked === 'confirm' ? { asked_at: now.toISOString() } : {}) } as Draft, now);
  return {
    ...askText(kind, d, o.lang, o.g, o.contacts, o.elderFirst),
    status: asked === 'confirm' ? 'action_confirm' : `action_ask_${asked}`,
    ...(asked === 'confirm' && id ? { action_id: id } : {}),
  };
}
/** A bare yes/no (or a button tap) is answered in the read-back's language: the button
 *  sends "Yes" in the APP's language, and an Arabic flow ended in English (live, 2026-12-07). */
export function replyLang(row: Row | null, text: string, button: boolean, fallback: Lang): Lang {
  const l = row?.draft?.lang;
  return l && (button || yesNo(text) !== 'other') ? l : fallback;
}
const dupText = (lang: Lang) => (lang === 'en' ? 'That\'s already done ✓' : 'اتعملت خلاص ✓');

// ── add_condition (step35a) ─────────────────────────────────────────────────────
/** After Rafiq read a diagnosis on a paper: a ready read-back ("add X to the history?") that a
 *  Yes runs. Any open draft of this person is closed first (one open draft per person).
 *  Returns the draft's id for the Yes button, or null (then no button: the reply still reads). */
export async function offerCondition(svc: SupabaseClient, o: { author: string; elder: string; condition: string; label: string; lang: Lang; family?: boolean; now?: Date }): Promise<string | null> {
  const now = o.now ?? new Date();
  await svc.from('rafiq_actions').update({ status: 'cancelled', draft: {}, updated_at: now.toISOString() }).eq('author_id', o.author).eq('status', 'open');
  const d: Draft & { asked_at: string } = { condition: o.condition, label: o.label, asked: 'confirm', asked_at: now.toISOString(), lang: o.lang, ...(o.family ? { family: true } : {}) };
  const { data, error } = await svc.from('rafiq_actions').insert({
    author_id: o.author, elder_id: o.elder, kind: 'add_condition', draft: d, expires_at: new Date(now.getTime() + DRAFT_MINUTES * 60_000).toISOString(),
  }).select('id').single();
  return error ? null : ((data as { id?: string } | null)?.id ?? null);
}
// ── add_meals (step35c) ─────────────────────────────────────────────────────────
/** After a food plan: one open draft "put these meals as reminders?", ready for its Yes. */
export async function offerMeals(svc: SupabaseClient, o: { author: string; elder: string; meals: NonNullable<Draft['meals']>; lang: Lang; family?: boolean; now?: Date }): Promise<string | null> {
  if (!o.meals.length) return null;
  const now = o.now ?? new Date();
  await svc.from('rafiq_actions').update({ status: 'cancelled', draft: {}, updated_at: now.toISOString() }).eq('author_id', o.author).eq('status', 'open');
  const days = new Set(o.meals.map((m) => m.date)).size;
  const d: Draft & { asked_at: string } = { meals: o.meals, days, asked: 'confirm', asked_at: now.toISOString(), lang: o.lang, ...(o.family ? { family: true } : {}) };
  const { data, error } = await svc.from('rafiq_actions').insert({
    author_id: o.author, elder_id: o.elder, kind: 'add_meals', draft: d, expires_at: new Date(now.getTime() + DRAFT_MINUTES * 60_000).toISOString(),
  }).select('id').single();
  return error ? null : ((data as { id?: string } | null)?.id ?? null);
}

// ── share_meals (step37a) ───────────────────────────────────────────────────────
/** "May I tell your family what you ate?", with its Yes button. Once a week at most, and never
 *  again after a yes or a no (profiles.rafiq_meals_sharing). null = don't ask now. */
export async function offerShareMeals(svc: SupabaseClient, o: { elder: string; source: string; lang: Lang; now?: Date }): Promise<string | null> {
  const now = o.now ?? new Date();
  const { count, error: e } = await svc.from('rafiq_actions').select('id', { count: 'exact', head: true })
    .eq('author_id', o.elder).in('kind', ['share_meals']).gte('created_at', new Date(now.getTime() - 7 * 86400_000).toISOString());
  if (e || (count ?? 0) > 0) return null;
  await svc.from('rafiq_actions').update({ status: 'cancelled', draft: {}, updated_at: now.toISOString() }).eq('author_id', o.elder).eq('status', 'open');
  const d: Draft & { asked_at: string } = { source: o.source, asked: 'confirm', asked_at: now.toISOString(), lang: o.lang };
  const { data, error } = await svc.from('rafiq_actions').insert({
    author_id: o.elder, elder_id: o.elder, kind: 'share_meals', draft: d, expires_at: new Date(now.getTime() + DRAFT_MINUTES * 60_000).toISOString(),
  }).select('id').single();
  return error ? null : ((data as { id?: string } | null)?.id ?? null);
}
/** Yes / no to it, saved with the elder's own sign-in. Anything else: not an answer, asked again later. */
async function shareTurn(deps: ActionDeps, row: Row, text: string, confirmId: string | null | undefined, lang: Lang, g: Gender, now: Date): Promise<ActionResult | null> {
  const c = await confirmed(deps, row, text, confirmId, now);
  if (c === 'reask') {
    await save(deps.svc, row, row.elder_id, row.elder_id, 'share_meals', { ...row.draft, asked_at: now.toISOString() } as Draft, now);
    return { confirm: true, text: shareAsk(lang, g), status: 'action_confirm', action_id: row.id };
  }
  if (c === 'other') { await close(deps.svc, row.id, 'cancelled'); return null; }
  const source = row.draft.source ?? null;
  if (!(await claim(deps.svc, row.id))) return { text: dupText(lang), status: 'action_dup' };
  const r = await deps.user.rpc('set_rafiq_meals_sharing', { p_on: c === 'run' });
  if (r.error) return { text: shareFailed(lang), status: 'action_failed' };
  return c === 'run' ? { text: shareReply(true, lang, g), status: 'action_done', done: 'share_meals', source } : { text: shareReply(false, lang, g), status: 'action_cancelled' };
}

/** Yes → add_health_condition / add_meal_reminders with the person's OWN sign-in (the elder,
 *  or the primary caretaker): the server checks can_manage_medicines. */
async function runCondition(deps: ActionDeps, row: Row, lang: Lang, g: Gender): Promise<ActionResult> {
  const d = { ...row.draft };
  const kind = row.kind as 'add_condition' | 'add_meals';
  if (!(await claim(deps.svc, row.id))) return { text: dupText(lang), status: 'action_dup' };
  const r = kind === 'add_meals'
    ? await deps.user.rpc('add_meal_reminders', { p_elder: row.elder_id, p_meals: d.meals ?? [] })
    : await deps.user.rpc('add_health_condition', { p_elder: row.elder_id, p_condition: d.condition });
  if (r.error) {
    await deps.svc.from('rafiq_actions').update({ status: 'cancelled' }).eq('id', row.id);
    return { text: failText(kind, lang), status: 'action_failed' };
  }
  if (kind === 'add_meals' && typeof r.data === 'number') d.meals = (d.meals ?? []).slice(0, r.data);   // the ones still ahead
  return { text: doneText(kind, d, lang, g, '', false), done: kind, status: 'action_done' };
}
/** An open add_condition draft: yes runs it, no cancels, anything else leaves it for the chat. */
async function conditionTurn(deps: ActionDeps, row: Row, text: string, confirmId: string | null | undefined, lang: Lang, g: Gender, tpl: Tpl, now: Date): Promise<ActionResult | null> {
  // «ضيف دوا» / "add a medicine" starts like a yes ("ضيف", "add"): it is a new action, never a
  // yes to the diagnosis (the prescription reading itself invites it).
  const newAction = !confirmId && (asksAddMedicine(text) || asksMessageMember(text, tpl.contacts) || asksMessageElder(text, tpl.elderFirst));
  const c = newAction ? 'other' : await confirmed(deps, row, text, confirmId, now);
  if (c === 'no') { await close(deps.svc, row.id, 'cancelled'); return { text: cancelText(lang, g).replace(/ يا حاج(ة)?/, row.draft.family ? '' : '$&'), status: 'action_cancelled' }; }
  if (c === 'run') return runCondition(deps, row, lang, g);
  if (c === 'reask') return ask(deps.svc, row, row.elder_id, row.elder_id, row.kind as 'add_condition' | 'add_meals', row.draft, tpl, now);   // row exists: only updated
  await close(deps.svc, row.id, 'cancelled');
  return null;
}

// ── Elder ─────────────────────────────────────────────────────────────────────

export async function elderAction(deps: ActionDeps, o: {
  elder: string; text: string; lang: Lang; g: Gender; elderFirst: string; contacts: Contact[]; confirmId?: string | null;
}): Promise<ActionResult | null> {
  const { svc } = deps;
  const now = deps.now ?? new Date();
  const { elder, text, g, contacts } = o;
  let lang = o.lang;
  const tpl: Tpl = { lang, g, contacts, elderFirst: o.elderFirst };
  if (o.confirmId) {
    // The Yes button: run that exact draft, or say it is already done.
    const { data } = await svc.from('rafiq_actions').select('id, elder_id, kind, draft, expires_at, status').eq('id', o.confirmId).eq('author_id', elder).maybeSingle();
    if (data && data.status !== 'open') return { text: dupText(lang), status: 'action_dup' };
  }
  let row = await openDraft(svc, elder, now);
  if (row && row.kind === 'message_elder') { await close(svc, row.id, 'cancelled'); row = null; }
  lang = replyLang(row, text, !!o.confirmId, lang); tpl.lang = lang;

  if (row && row.kind === 'share_meals') {
    const r = await shareTurn(deps, row, text, o.confirmId, lang, g, now);
    if (r) return r;
    row = null;
  }
  if (row && (row.kind === 'add_condition' || row.kind === 'add_meals')) {
    const r = await conditionTurn(deps, row, text, o.confirmId, lang, g, tpl, now);
    if (r) return r;
    row = null;   // closed: the message is something else («ضيف دوا» after a prescription) and goes on below
  }
  if (row) {
    const c = await confirmed(deps, row, text, o.confirmId, now);
    if (c === 'no') { await close(svc, row.id, 'cancelled'); return { text: cancelText(lang, g), status: 'action_cancelled' }; }
    if (c === 'run') return await runElder(deps, row, { ...o, lang });
    if (c === 'reask') return ask(svc, row, elder, elder, row.kind, row.draft, tpl, now);
    // "Who should I send it to?" answered with a name (or a tap on a name chip).
    const picked = row.kind === 'message_member' && row.draft.asked === 'to' ? pickContact(text, contacts) : null;
    if (picked) return ask(svc, row, elder, elder, row.kind, { ...row.draft, to: picked.user_id }, tpl, now);
    const e = await read(deps, ELDER_ACTION_PROMPT, text, row, contacts, o.elderFirst, ['add_medicine', 'message_member'], now);
    if (e === 'failed') return ask(svc, row, elder, elder, row.kind, row.draft, tpl, now);
    const adds = e.name || e.dose || e.times || e.message || e.to;
    if (!adds && e.intent !== row.kind) {
      // Something else now: leave the action and let the chat answer.
      await close(svc, row.id, 'cancelled');
      return null;
    }
    return ask(svc, row, elder, elder, row.kind, merge(row.draft, e, contacts), tpl, now);
  }

  // No draft: only a message that looks like an action costs a model call.
  const med = asksAddMedicine(text);
  const msg = !med && asksMessageMember(text, contacts);
  if (!med && !msg) return null;
  const e = await read(deps, ELDER_ACTION_PROMPT, text, null, contacts, o.elderFirst, ['add_medicine', 'message_member'], now);
  if (e === 'failed' || e.intent === 'none') return null;
  const kind = e.intent;
  const limit = kind === 'add_medicine' ? MEDS_PER_DAY : RELAYS_PER_DAY;
  if (await doneToday(svc, elder, [kind], now) >= limit) return { text: limitText(lang), status: 'action_limit' };
  let d = merge({}, e, contacts);
  if (kind === 'message_member' && !d.to) {
    const c = pickContact(text, contacts) ?? onlyFamily(contacts);
    if (c) d = { ...d, to: c.user_id };
  }
  return ask(svc, null, elder, elder, kind, d, tpl, now);
}

async function runElder(deps: ActionDeps, row: Row, o: { elder: string; lang: Lang; g: Gender; elderFirst: string; contacts: Contact[] }): Promise<ActionResult> {
  const { svc, user } = deps;
  const d = { ...row.draft };                                    // claim() clears the stored draft
  if (!(await claim(svc, row.id))) return { text: dupText(o.lang), status: 'action_dup' };
  const undo = () => svc.from('rafiq_actions').update({ status: 'cancelled' }).eq('id', row.id);
  if (row.kind === 'add_medicine') {
    const r = await user.rpc('add_medicine', { p_elder_id: o.elder, p_name: d.name, p_dose: d.dose, p_times: d.times });
    if (r.error) { await undo(); return { text: failText('add_medicine', o.lang), status: 'action_failed' }; }
    const carer = o.contacts.some((c) => c.relation === 'primary_caretaker');
    const texts = medicinePush(o.elderFirst || '—', d.name!, d.dose!, d.times!);
    if (carer) {
      await deps.push({
        elder_id: o.elder, severity: 'info', source_kind: 'rafiq', exclude_roles: ['doctor'],
        title_ar: texts.ar.title, body_ar: texts.ar.body, texts, extra_data: { kind: 'medicine_added' },
      });
    }
    return { text: doneText('add_medicine', d, o.lang, o.g, '', carer), done: 'add_medicine', medicine_added: true, status: 'action_done' };
  }
  // message_member: the elder's own message, sent with the elder's sign-in.
  const to = o.contacts.find((c) => c.user_id === d.to);
  if (!to || !d.message) { await undo(); return { text: failText('message_member', o.lang), status: 'action_failed' }; }
  const conv = await user.rpc('get_or_create_direct_conversation', { p_other_user: to.user_id });
  const ins = conv.error || !conv.data ? { error: conv.error ?? new Error('no_conversation') }
    : await user.from('messages').insert({ conversation_id: conv.data, sender_id: o.elder, kind: 'text', body_text: `${d.message}\n${VIA_RAFIQ[o.lang]}` });
  if (ins.error) { await undo(); return { text: failText('message_member', o.lang), status: 'action_failed' }; }
  const texts = messagePush(o.elderFirst || '—');
  await deps.push({
    elder_id: o.elder, severity: 'info', source_kind: 'rafiq', recipients: 'user', user_id: to.user_id,
    title_ar: texts.ar.title, body_ar: texts.ar.body, texts, extra_data: { kind: 'message', conversation_id: conv.data },
  });
  return { text: doneText('message_member', d, o.lang, o.g, to.name, false), done: 'message_member', status: 'action_done' };
}

// ── Caregiver ─────────────────────────────────────────────────────────────────

export async function familyAction(deps: ActionDeps, o: {
  me: string; meFirst: string; elder: string; elderFirst: string; elderLang: Lang; text: string; lang: Lang; confirmId?: string | null;
}): Promise<ActionResult | null> {
  const { svc } = deps;
  const now = deps.now ?? new Date();
  const people: Contact[] = o.meFirst ? [{ user_id: o.me, name: o.meFirst, relation: 'me' }] : [];
  const tpl: Tpl = { lang: o.lang, g: null, contacts: people, elderFirst: o.elderFirst };
  const noHonorific = (s: string) => s.replace(/ يا حاج(ة)?/, '');
  if (o.confirmId) {
    const { data } = await svc.from('rafiq_actions').select('id, status').eq('id', o.confirmId).eq('author_id', o.me).maybeSingle();
    if (data && data.status !== 'open') return { text: dupText(o.lang), status: 'action_dup' };
  }
  let row = await openDraft(svc, o.me, now);
  if (row && (row.elder_id !== o.elder || (row.kind !== 'message_elder' && row.kind !== 'add_condition' && row.kind !== 'add_meals'))) { await close(svc, row.id, 'cancelled'); row = null; }
  o = { ...o, lang: replyLang(row, o.text, !!o.confirmId, o.lang) }; tpl.lang = o.lang;
  if (row && (row.kind === 'add_condition' || row.kind === 'add_meals')) {
    const r = await conditionTurn(deps, row, o.text, o.confirmId, o.lang, null, tpl, now);
    if (r) return r;
    row = null;
  }

  if (row) {
    // «ابعت له اهلا» starts like a yes ("ابعت"): with more words it is a NEW message, and taking it
    // as a yes would send the old words.
    const newWords = !o.confirmId && asksMessageElder(o.text, o.elderFirst) && o.text.trim().split(/\s+/).length > 2;
    const c = newWords ? 'other' : await confirmed(deps, row, o.text, o.confirmId, now);
    if (c === 'no') { await close(svc, row.id, 'cancelled'); return { text: noHonorific(cancelText(o.lang, null)), status: 'action_cancelled' }; }
    if (c === 'reask') return ask(svc, row, o.me, o.elder, 'message_elder', row.draft, tpl, now);
    if (c === 'run') {
      const d = { ...row.draft };                                  // claim() clears the stored draft
      if (!d.message) { await close(svc, row.id, 'cancelled'); return { text: failText('message_elder', o.lang), status: 'action_failed' }; }
      if (!(await claim(svc, row.id))) return { text: dupText(o.lang), status: 'action_dup' };
      const ins = await svc.from('rafiq_messages').insert({ elder_id: o.elder, role: 'rafiq', kind: 'relay', text: relayText(o.meFirst || '—', d.message, o.elderLang), provider: 'relay' });
      if (ins.error) {
        await svc.from('rafiq_actions').update({ status: 'cancelled' }).eq('id', row.id);
        return { text: failText('message_elder', o.lang), status: 'action_failed' };
      }
      const texts = relayPush(o.meFirst || '—');
      await deps.push({
        elder_id: o.elder, severity: 'info', source_kind: 'rafiq', recipients: 'elder',
        title_ar: texts.ar.title, body_ar: texts.ar.body, texts, extra_data: { screen: 'rafiq-chat', kind: 'relay' },
      });
      return { text: doneText('message_elder', d, o.lang, null, o.elderFirst, false), done: 'message_elder', status: 'action_done' };
    }
    const e = await read(deps, FAMILY_ACTION_PROMPT, o.text, row, people, o.elderFirst, ['message_elder'], now);
    if (e === 'failed') return ask(svc, row, o.me, o.elder, 'message_elder', row.draft, tpl, now);
    if (!e.message && e.intent !== 'message_elder') { await close(svc, row.id, 'cancelled'); return null; }
    return ask(svc, row, o.me, o.elder, 'message_elder', merge(row.draft, e, people), tpl, now);
  }

  if (!asksMessageElder(o.text, o.elderFirst)) return null;
  const e = await read(deps, FAMILY_ACTION_PROMPT, o.text, null, people, o.elderFirst, ['message_elder'], now);
  if (e === 'failed' || e.intent !== 'message_elder') return null;
  if (await doneToday(svc, o.me, ['message_elder'], now) >= RELAYS_PER_DAY) return { text: limitText(o.lang), status: 'action_limit' };
  return ask(svc, null, o.me, o.elder, 'message_elder', merge({}, e, people), tpl, now);
}
