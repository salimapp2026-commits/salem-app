// rafiq-chat (verify_jwt: true). The elder talks to Rafiq; a language model on Fireworks
// answers. Design: docs/rafiq-chat-design.md.
//
//   POST { text?, image_path?, audio_path? }   → { reply, provider, message_id, blocked?, transcript? }
//   audio_path (D1): Whisper v3 → the words run the same pipeline as text; the clip is
//   deleted right after. image_path (D2): one vision call (JSON only) → fixed replies
//   (_shared/rafiq_media.ts); lab / X-ray kept in rafiq_medical_files, other photos deleted.
//   Food / anything else: the photo note (description + its words) is kept on the elder's row
//   (photo_note, step34g) so follow-up questions still see it; never for medical photos.
//   POST { warmup: true }                        → { warm: true }   (boots the function, nothing else)
//
//   1. the caller must be an elder with Rafiq chat switched on (consent); kill switch;
//      daily limits (rafiq_take_quota)
//   2. crisis words → NO model call: a fixed warm reply + raise_crisis_alert() (elder's
//      JWT). A fall with pain, or chest pain / can't breathe → raise_rafiq_urgent() + a fixed reply.
//   3. short context (Rafiq ML, readings, medicine times, plans, last messages, Cairo
//      time). Nothing that identifies the person goes to the model.
//   4. DeepSeek → GLM → the canned line (_shared/llm.ts); the output filter on the reply
//   5. both messages saved; plans + mood extracted AFTER the reply (waitUntil)
//
// Logs: provider, model, latency, tokens, status and the provider's error code (cleaned
// by safeError: no quoted text, no Arabic, nothing the elder wrote). Never message
// text, images or audio.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { type Gender, type Lang, chestReply, crisisReply, crisisWords, isChestEmergency, isCrisis, isPainAfterFall, langFix, langMismatch, painAfterFallReply, textLang } from '../_shared/crisis.ts';
import { type Attempt, type ChatMsg, type LlmConfig, canned, complete, familyOf, mergeLlmConfig } from '../_shared/llm.ts';
import { type LabCompare, compareLabs, filePush, filedPaper, imageReply, paperReply, paperSummary, labCompareSummary, labCompareText, labSummary, storedLabValues, notHeard, photoAsText, photoFailed, photoNote, sttConfig, toBase64, transcribe, withPhotoNote, xraySummary } from '../_shared/rafiq_media.ts';
import { seePhoto } from '../_shared/rafiq_vision.ts';
import { CONTACT_FIX, contactOffer, filterReply } from '../_shared/rafiqSafety.ts';
import { type Med, matchMedicine, medSlips, medsFix, medsSafeLine } from '../_shared/rafiq_meds.ts';
import { chronological, mealsAsk, withoutActions } from '../_shared/rafiq_actions.ts';
import { elderAction, elderContacts, offerCondition, offerMeals, offerShareMeals } from '../_shared/rafiq_actions_run.ts';
import { asksStopSharing, ateMessages, ateSignal, parseAte, shareAsk, shareFailed, shareReply } from '../_shared/rafiq_ate.ts';
import { asksRecipe, localToday, planMeals, scheduleMeals } from '../_shared/rafiq_meals.ts';
import { FOOD_FIX, type HealthProfile, aboutFood, agreedToHealth, asksDietPlan, fixPlanEnding, healthFromRow, measuresAsk, parseMeasures, profileWords } from '../_shared/rafiq_health.ts';
import { PLAN_FIX, PLAN_TOKENS, clipForModel, planFailed, spanFor, writePlan } from '../_shared/rafiq_plan.ts';
import { EXTRACT_PROMPT, type RafiqContext, fillPlaceholders, genderFix, genderSlips, keepPlans, maskPeople, medName, modelMessages, neutralReasons, parseExtraction } from '../_shared/rafiq_prompt.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const FIREWORKS_API_KEY = Deno.env.get('FIREWORKS_API_KEY');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const tz = 'Africa/Cairo';
const fmtCairo = (d: Date, withDay = false) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...(withDay ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const cairoDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);

/** A plan's due day only ("today" / "tomorrow" / "Sunday"): its clock time is our own
 *  estimate, so the model never gets one to repeat. */
function dayLabel(iso: string): string {
  const d = cairoDay(new Date(iso));
  const today = cairoDay();
  const tomorrow = cairoDay(new Date(Date.now() + 86400_000));
  if (d === today) return 'today';
  if (d === tomorrow) return 'tomorrow';
  return d < today ? `earlier (${d})` : new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long' }).format(new Date(iso));
}

function genderOf(g: string | null | undefined): Gender {
  const s = (g ?? '').toLowerCase();
  if (['f', 'female', 'woman', 'أنثى', 'انثى', 'ست'].includes(s)) return 'f';
  if (['m', 'male', 'man', 'ذكر', 'راجل'].includes(s)) return 'm';
  return null;
}

async function logAttempts(svc: SupabaseClient, elder: string, purpose: string, attempts: Attempt[], extra?: { provider: string; status: string }) {
  // error = safeError() output: a provider's error type/code/message, never prompt text.
  const rows = attempts.map((a) => ({ elder_id: elder, purpose, provider: a.provider, model: a.model, latency_ms: a.latency_ms, tokens_in: a.tokens_in, tokens_out: a.tokens_out, status: a.status, error: a.error ?? null }));
  if (extra) rows.push({ elder_id: elder, purpose, provider: extra.provider, model: null as unknown as string, latency_ms: 0, tokens_in: null, tokens_out: null, status: extra.status, error: null });
  if (rows.length) await svc.from('rafiq_llm_log').insert(rows).then(() => undefined, () => undefined);
}

/** The extraction model first (JSON mode, thinking off), then the other chat models. */
function extractProviders(cfg: LlmConfig) {
  const model = cfg.extract_model ?? cfg.providers[cfg.providers.length - 1]?.model;
  if (!model) return cfg.providers;
  const same = cfg.providers.find((p) => p.model === model);
  return [
    { ...(same ?? { name: familyOf(model), reasoning_effort: 'none' }), model, timeout_ms: 15000 },
    ...cfg.providers.filter((p) => p.model !== model),
  ];
}

/** Internal push (notify-fanout, service role). Fire and forget. */
async function push(body: Record<string, unknown>) {
  await fetch(`${SUPABASE_URL}/functions/v1/notify-fanout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE}`, apikey: SERVICE_ROLE, 'Content-Type': 'application/json', 'x-salem-system-call': '1' },
    body: JSON.stringify(body),
  }).then(() => undefined, () => undefined);
}

async function primaryCaretaker(svc: SupabaseClient, elder: string): Promise<string | null> {
  const { data: circle } = await svc.from('care_circles').select('id').eq('elder_id', elder).maybeSingle();
  if (!circle) return null;
  const { data: m } = await svc.from('care_circle_members').select('user_id')
    .eq('circle_id', circle.id).eq('member_role', 'primary_caretaker').eq('status', 'active').limit(1).maybeSingle();
  if (!m) return null;
  const { data: p } = await svc.from('profiles').select('display_name').eq('id', m.user_id).maybeSingle();
  return (p?.display_name ?? '').trim().split(/\s+/)[0] || null;
}

async function buildContext(svc: SupabaseClient, elder: string, lang: Lang, gender: Gender, elderName: string): Promise<RafiqContext> {
  const now = new Date();
  const today = cairoDay(now);
  const [score, hr, skin, steps, last, rems, plans, health, lab] = await Promise.all([
    svc.from('rafiq_scores').select('level, learning, reasons, scored_for').eq('elder_id', elder)
      .order('scored_for', { ascending: false }).limit(1).maybeSingle(),
    svc.from('vitals').select('value_numeric, captured_at, device_id').eq('elder_id', elder).eq('kind', 'heart_rate')
      .order('captured_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('vitals').select('value_numeric, captured_at, device_id').eq('elder_id', elder).eq('kind', 'skin_temperature')
      .order('captured_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('vitals').select('value_numeric').eq('elder_id', elder).eq('kind', 'steps')
      .gte('captured_at', new Date(`${today}T00:00:00+02:00`).toISOString()),
    svc.from('vitals').select('created_at').eq('elder_id', elder).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('reminders').select('title, local_time, medication_id, medications(name)').eq('elder_id', elder)
      .eq('active', true).eq('kind', 'medication').order('local_time'),
    svc.from('rafiq_plans').select('activity, description, due_at, status').eq('elder_id', elder)
      .in('status', ['pending', 'asked']).order('due_at').limit(6),
    // step35a: the health history + the lab's marks on the latest result (both may be missing
    // before the migration: then no health lines, as before).
    svc.from('elder_health_profiles').select('conditions, other_conditions, allergies, weight_kg, height_cm').eq('elder_id', elder).maybeSingle(),
    svc.from('rafiq_medical_files').select('lab_values, created_at').eq('elder_id', elder).eq('kind', 'lab')
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const labRow = lab.error ? null : (lab.data as { lab_values?: unknown; created_at?: string } | null);

  const recent = (iso?: string | null, hours = 12) => !!iso && now.getTime() - new Date(iso).getTime() < hours * 3600_000;
  const meds = new Map<string, string[]>();
  for (const r of (rems.data ?? []) as { title: string | null; local_time: string | null; medications: { name?: string } | null }[]) {
    const name = medName(r.medications?.name || r.title || '');
    if (!name) continue;
    const list = meds.get(name) ?? [];
    if (r.local_time) list.push(r.local_time.slice(0, 5));
    meds.set(name, list);
  }
  // Rebuilt without the elder's name (the stored texts contain it).
  const reasons = neutralReasons(score.data?.reasons, lang, elderName);
  const stepRows = (steps.data ?? []) as { value_numeric: number | null }[];

  return {
    lang,
    gender,
    nowCairo: fmtCairo(now, true),
    ml: score.data ? { level: String(score.data.level), reasons, learning: !!score.data.learning, day: String(score.data.scored_for) } : null,
    vitals: {
      hr: hr.data && recent(hr.data.captured_at) ? { bpm: Math.round(Number(hr.data.value_numeric)), at: fmtCairo(new Date(hr.data.captured_at)), band: String(hr.data.device_id ?? '').startsWith('ble:') } : null,
      skin: skin.data && recent(skin.data.captured_at) ? { c: Number(skin.data.value_numeric), at: fmtCairo(new Date(skin.data.captured_at)), band: String(skin.data.device_id ?? '').startsWith('ble:') } : null,
      stepsToday: stepRows.length ? Math.round(stepRows.reduce((s, r) => s + Number(r.value_numeric ?? 0), 0)) : null,
      lastSync: last.data?.created_at ? fmtCairo(new Date(last.data.created_at), true) : null,
    },
    meds: [...meds.entries()].map(([name, times]) => ({ name, times })),
    plans: ((plans.data ?? []) as { activity: string; description: string; due_at: string; status: string }[])
      .map((p) => ({ activity: p.activity, description: p.description, due: dayLabel(p.due_at), status: p.status })),
    health: health.error ? null : {
      profile: healthFromRow(health.data),
      labs: storedLabValues(labRow?.lab_values).map(({ test, flag }) => ({ test, flag })),
      labDay: labRow?.created_at ? cairoDay(new Date(labRow.created_at)) : '',
    },
  };
}

/** The last n messages, as stored. modelMessages masks the caregiver's and the elder's
 *  names before anything reaches the model. */
async function history(svc: SupabaseClient, elder: string, n: number): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  type Row = { role: string; text: string; provider: string | null; kind: string | null; created_at: string | null; photo_note?: string | null };
  const q = (cols: string) => svc.from('rafiq_messages').select(cols).eq('elder_id', elder).order('created_at', { ascending: false }).limit(n + 6);
  let { data, error } = await q('role, text, provider, kind, created_at, photo_note');
  if (error) ({ data } = await q('role, text, provider, kind, created_at'));   // step34g not applied yet
  // The photo note (step34g) joins the caption BEFORE the empty-text filter: a photo sent
  // with no words is still a turn.
  return withoutActions(chronological(((data ?? []) as unknown as Row[]).map((m) => ({ ...m, text: withPhotoNote(m.text ?? '', m.photo_note) }))))
    .slice(-n)
    .filter((m) => m.text.trim())
    .map((m) => (m.role === 'elder' ? { role: 'user' as const, content: m.text } : { role: 'assistant' as const, content: clipForModel(m.text) }));
}

async function extractAfter(svc: SupabaseClient, cfg: LlmConfig, elder: string, text: string, sourceId: string | null, caregiver: string | null, elderName: string) {
  if (!text.trim() || !FIREWORKS_API_KEY || !cfg.llm_enabled) return;
  const model = cfg.extract_model ?? cfg.providers[cfg.providers.length - 1]?.model;
  if (!model) return;
  // The extraction model first (DeepSeek, thinking off, JSON mode), then the other chat
  // models as fallbacks, each with its own per-model settings.
  const same = cfg.providers.find((p) => p.model === model);
  const providers = [
    { ...(same ?? { name: familyOf(model), reasoning_effort: 'none' }), model, timeout_ms: 20000 },
    ...cfg.providers.filter((p) => p.model !== model),
  ];
  const r = await complete(cfg, [
    { role: 'system', content: EXTRACT_PROMPT },
    { role: 'user', content: `Cairo time: ${fmtCairo(new Date(), true)}\nMessage: ${maskPeople(text, caregiver, elderName)}` },
  ], { apiKey: FIREWORKS_API_KEY, json: true, maxTokens: 200, fallbackText: '{}', providers });
  await logAttempts(svc, elder, 'extract', r.attempts);
  if (r.provider === 'canned') return;
  const e = parseExtraction(r.text);
  e.plans = keepPlans(text, e.plans);   // never from a question, never about medicine
  const now = Date.now();
  // One open plan per activity per day: the same plan said again updates it.
  for (const p of e.plans) {
    const due = new Date(now + p.due_in_hours * 3600_000);
    const dayStart = new Date(`${cairoDay(due)}T00:00:00+02:00`);
    const { data: same } = await svc.from('rafiq_plans').select('id').eq('elder_id', elder).eq('activity', p.activity)
      .eq('status', 'pending').gte('due_at', dayStart.toISOString()).lt('due_at', new Date(dayStart.getTime() + 86400_000).toISOString())
      .limit(1).maybeSingle();
    if (same) {
      await svc.from('rafiq_plans').update({ description: p.description, due_at: due.toISOString(), source_message_id: sourceId, updated_at: new Date().toISOString() }).eq('id', same.id);
    } else {
      await svc.from('rafiq_plans').insert({ elder_id: elder, activity: p.activity, description: p.description, due_at: due.toISOString(), source_message_id: sourceId });
    }
  }
  for (const u of e.plan_updates) {
    const { data: open } = await svc.from('rafiq_plans').select('id').eq('elder_id', elder).eq('activity', u.activity)
      .in('status', ['pending', 'asked']).gte('due_at', new Date(now - 48 * 3600_000).toISOString())
      .order('due_at', { ascending: false }).limit(1).maybeSingle();
    if (open) await svc.from('rafiq_plans').update({ status: u.status, updated_at: new Date().toISOString() }).eq('id', open.id);
  }
  if (e.mood && (e.mood.score !== 0 || e.mood.tags.length)) {   // a neutral message is not a mood signal
    await svc.from('rafiq_mood_signals').insert({ elder_id: elder, day: cairoDay(), score: e.mood.score, signals: e.mood.tags });
  }
}

/** step37a: what they ate → rafiq_ate. Called only when the elder said the family may know. */
async function recordAte(svc: SupabaseClient, cfg: LlmConfig, elder: string, o: { id: string; text: string; question: string | null; saidAt: Date; caregiver: string | null; elderName: string }) {
  const m = (t: string) => maskPeople(t, o.caregiver, o.elderName);
  const r = await complete(cfg, ateMessages(m(o.text), o.question ? m(o.question) : null), { apiKey: FIREWORKS_API_KEY, json: true, maxTokens: 200, fallbackText: '{}', providers: extractProviders(cfg) });
  await logAttempts(svc, elder, 'extract', r.attempts);
  const meals = parseAte(r.text, o.saidAt);
  if (meals.length) await svc.from('rafiq_ate').insert(meals.map((x) => ({ ...x, elder_id: elder, message_id: o.id, said_at: o.saidAt.toISOString() })));
}
/** Rafiq's message just before this one (a relayed «كلت ولا لسه؟» counts). */
async function rafiqBefore(svc: SupabaseClient, elder: string, at: string): Promise<string | null> {
  const { data } = await svc.from('rafiq_messages').select('text').eq('elder_id', elder).eq('role', 'rafiq').lt('created_at', at)
    .gte('created_at', new Date(Date.parse(at) - 12 * 3600_000).toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return (data?.text as string | null) ?? null;
}
const later = (p: Promise<unknown>) =>
  (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p.catch(() => undefined));

type ImageOut = { reply: string; provider: string; action_id?: string } | { asText: string; note: string };
/** D2: one photo → a fixed reply (or, for "other", a line for the normal chat). */
async function handleImage(svc: SupabaseClient, user: SupabaseClient, cfg: LlmConfig, rawCfg: unknown, o: {
  elder: string; path: string; caption: string; lang: Lang; g: Gender; elderFirst: string; shared: boolean; carer: boolean; meds: Med[];
  health: HealthProfile | null;
  papers: boolean;   // agreed to the policy that describes reading + filing papers (HEALTH_POLICY)
}): Promise<ImageOut> {
  const bucket = svc.storage.from('rafiq-images');
  const drop = () => bucket.remove([o.path]).then(() => undefined, () => undefined);
  const dl = await bucket.download(o.path);
  if (dl.error || !dl.data || dl.data.size > 3_200_000) {
    await logAttempts(svc, o.elder, 'vision', [], { provider: 'vision', status: 'download_failed' });
    return { reply: photoFailed(o.lang, o.g), provider: 'vision_failed' };
  }
  const r = await seePhoto(cfg, rawCfg, FIREWORKS_API_KEY, toBase64(new Uint8Array(await dl.data.arrayBuffer())), o.caption);
  await logAttempts(svc, o.elder, 'vision', r.attempts);
  const v = r.v;
  if (!v) {
    await drop();
    await logAttempts(svc, o.elder, 'vision', [], { provider: r.provider, status: 'vision_unparsed' });
    return { reply: photoFailed(o.lang, o.g), provider: 'vision_failed' };
  }
  switch (v.kind) {
    case 'emergency': {
      await drop();
      const alert = await user.rpc('raise_rafiq_urgent', { p_reason: 'injury_photo' });
      return { reply: painAfterFallReply(o.lang, o.g, !alert.error), provider: 'crisis' };
    }
    case 'lab':
    case 'xray': {
      // step34h: a lab result is compared with the previous one in the file (better / not
      // better → book a doctor visit). Before the column exists: no comparison, saved as before.
      let cmp: LabCompare | null = null;
      let prevDay = { en: '', ar: '' };
      if (v.kind === 'lab') {
        const prev = await svc.from('rafiq_medical_files').select('lab_values, created_at').eq('elder_id', o.elder).eq('kind', 'lab')
          .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (!prev.error && prev.data) {
          cmp = compareLabs(v.lab_values, storedLabValues((prev.data as { lab_values?: unknown }).lab_values));
          const d = new Date(String((prev.data as { created_at: string }).created_at));
          prevDay = {
            en: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }),
            ar: d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }),
          };
        }
      }
      const row: Record<string, unknown> = {
        elder_id: o.elder, kind: v.kind, image_path: o.path,
        summary_en: v.kind === 'lab' ? labSummary(v.lab_values, 'en') + (cmp ? `\n${labCompareSummary(cmp, 'en', prevDay.en)}` : '') : xraySummary('en', v.xray),
        summary_ar: v.kind === 'lab' ? labSummary(v.lab_values, 'ar') + (cmp ? `\n${labCompareSummary(cmp, 'ar', prevDay.ar)}` : '') : xraySummary('ar', v.xray),
      };
      let ins = await svc.from('rafiq_medical_files').insert(v.kind === 'lab' ? { ...row, lab_values: v.lab_values.map(({ test, value, unit, flag }) => ({ test, value, unit, flag })) } : row);
      if (ins.error && v.kind === 'lab') ins = await svc.from('rafiq_medical_files').insert(row);   // step34h not applied yet
      if (ins.error) { await drop(); return { reply: photoFailed(o.lang, o.g), provider: 'vision_failed' }; }
      const tell = o.shared && o.carer;
      if (tell) {
        const texts = filePush(v.kind, o.elderFirst || '—', o.g, v.kind === 'xray' && !!v.xray?.possible);
        await push({ elder_id: o.elder, severity: 'info', source_kind: 'rafiq', exclude_roles: ['doctor'],
          title_ar: texts.ar.title, body_ar: texts.ar.body, texts, extra_data: { kind: `rafiq_${v.kind}` } });
      }
      const base = imageReply(v.kind, { lang: o.lang, g: o.g, shared: tell, lab: v.lab_values, xray: v.xray });
      return { reply: cmp ? `${base}\n\n${labCompareText(cmp, o.lang, o.g, o.lang === 'en' ? prevDay.en : prevDay.ar)}` : base, provider: 'vision' };
    }
    case 'medicine_box': {
      await drop();
      const med = v.medicine_name ? matchMedicine(v.medicine_name, o.meds) : null;
      return { reply: imageReply('medicine_box', { lang: o.lang, g: o.g, shared: o.shared, med }), provider: 'vision' };
    }
    case 'food': {
      await drop();
      const { data: plan } = await svc.from('rafiq_plans').select('id').eq('elder_id', o.elder).eq('activity', 'cook')
        .in('status', ['pending', 'asked']).gte('due_at', new Date(Date.now() - 48 * 3600_000).toISOString())
        .order('due_at', { ascending: false }).limit(1).maybeSingle();
      if (plan) await svc.from('rafiq_plans').update({ status: 'done', updated_at: new Date().toISOString() }).eq('id', plan.id);
      // The chat model answers the actual question (a recipe, "is this good for me?", praise).
      return { asText: photoAsText(v.describe, o.caption, o.lang, v.text ?? null), note: photoNote(v.describe, o.lang, v.text ?? null) };
    }
    case 'medical_paper': {
      if (!o.papers) {
        await drop();
        return { reply: imageReply('medical_paper', { lang: o.lang, g: o.g, shared: o.shared }), provider: 'vision' };
      }
      // step35a: Rafiq reads the paper (fixed template), files it as 'document', and offers to add
      // a diagnosis the paper writes to the health history (Yes button). Before the migration the
      // insert fails: the photo is dropped and the reply doesn't say "saved".
      const p = v.paper ?? { type: 'report' as const, medicines: [], diagnoses: [], reading: null, summary_en: null, summary_ar: null };
      const file = filedPaper(p);
      const ins = file
        ? await svc.from('rafiq_medical_files').insert({
          elder_id: o.elder, kind: 'document', image_path: o.path, summary_en: paperSummary(p, 'en'), summary_ar: paperSummary(p, 'ar'),
        })
        : { error: new Error('not_filed') };
      if (ins.error) await drop();
      const h = o.health;
      const has = (d: { en: string; ar: string; key: string | null }) => !!h && ((d.key != null && (h.conditions as string[]).includes(d.key))
        || [d.en, d.ar].some((x) => x && h.other.toLowerCase().includes(x.toLowerCase())));
      const dx = h && file ? p.diagnoses.find((d) => !has(d)) : undefined;
      const label = dx ? (o.lang === 'en' ? dx.en : dx.ar) : null;
      const actionId = dx && label ? await offerCondition(svc, { author: o.elder, elder: o.elder, condition: dx.key ?? label, label, lang: o.lang }) : null;
      return {
        reply: paperReply(p, { lang: o.lang, g: o.g, saved: !ins.error, offer: actionId ? label : null }),
        provider: actionId ? 'paper_offer' : 'vision',   // 'paper_offer': a typed yes counts, and it stays in the history
        ...(actionId ? { action_id: actionId } : {}),
      };
    }
    case 'pills':
    case 'wound':
      await drop();
      return { reply: imageReply(v.kind, { lang: o.lang, g: o.g, shared: o.shared }), provider: 'vision' };
    default:
      await drop();
      return { asText: photoAsText(v.describe, o.caption, o.lang, v.text ?? null), note: photoNote(v.describe, o.lang, v.text ?? null) };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return json(401, { error: 'unauthorized' });

  let body: { text?: unknown; image_path?: unknown; audio_path?: unknown; warmup?: unknown; confirm_id?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: 'bad_json' }); }
  // Warm-up ping (before a demo, or when the chat screen opens): boots this function
  // so the first real message doesn't pay the cold start. No DB, no model, no log.
  // The gateway has already checked the JWT (verify_jwt), so the anon key is enough.
  if (body?.warmup === true) return json(200, { warm: true });

  const userClient = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: u } = await userClient.auth.getUser(auth.slice(7));
  // step35a: the health history + medical papers only for someone who agreed to the policy that says so.
  const healthOk = agreedToHealth(u?.user?.user_metadata);
  const elder = u?.user?.id;
  if (!elder) return json(401, { error: 'unauthorized' });
  let text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  const imagePath = typeof body.image_path === 'string' && body.image_path.startsWith(`${elder}/`) ? body.image_path : null;
  const audioPath = typeof body.audio_path === 'string' && body.audio_path.startsWith(`${elder}/`) ? body.audio_path : null;
  if (!text && !imagePath && !audioPath) return json(400, { error: 'empty' });

  const [{ data: prof }, { data: cfgRow }, { data: chatRow }] = await Promise.all([
    svc.from('profiles').select('role, gender, preferred_locale, display_name, rafiq_chat_enabled, rafiq_voice_enabled, rafiq_image_sharing_enabled').eq('id', elder).maybeSingle(),
    svc.from('app_config').select('value').eq('key', 'rafiq_llm').maybeSingle(),
    svc.from('app_config').select('value').eq('key', 'rafiq_chat').maybeSingle(),
  ]);
  if (!prof || prof.role !== 'elder') return json(403, { error: 'elders_only' });
  // Test accounts only until the privacy policy is updated (app_config rafiq_llm.access).
  const avail = await userClient.rpc('rafiq_llm_available');
  if (avail.data !== true) return json(403, { error: 'not_available' });
  if (!prof.rafiq_chat_enabled) return json(403, { error: 'no_consent' });
  if (audioPath && !prof.rafiq_voice_enabled) return json(403, { error: 'no_voice_consent' });
  const cfg = mergeLlmConfig(cfgRow?.value);
  const gender = genderOf(prof.gender);
  const fallbackLang: Lang = String(prof.preferred_locale ?? 'ar').startsWith('en') ? 'en' : 'ar';

  // D1: voice → text (Whisper v3). The clip is deleted right after, whatever happens; the
  // words then run the same pipeline as typed text (crisis words first).
  let transcript: string | null = null;
  if (audioPath) {
    const stt = sttConfig(cfgRow?.value);
    let res: { text: string; status: string; latency_ms: number; error?: string | null } = { text: '', status: 'download_failed', latency_ms: 0 };
    try {
      const dl = await svc.storage.from('rafiq-audio').download(audioPath);
      if (!dl.error && dl.data && dl.data.size <= 2_100_000) {
        res = await transcribe(new Uint8Array(await dl.data.arrayBuffer()), dl.data.type || 'audio/mp4', { stt, apiKey: FIREWORKS_API_KEY });
      }
    } finally {
      await svc.storage.from('rafiq-audio').remove([audioPath]).then(() => undefined, () => undefined);
    }
    await logAttempts(svc, elder, 'stt', [{ provider: 'whisper', model: stt.model, latency_ms: res.latency_ms, status: res.status, tokens_in: null, tokens_out: null, error: res.error ?? null }]);
    if (!res.text) return json(200, { reply: notHeard(textLang(text, fallbackLang), gender), provider: 'stt', transcript: '' });
    transcript = res.text;
    text = text ? `${text} ${res.text}` : res.text;
  }
  // Every reply below carries the transcript, so the app can show what it heard.
  const out = (status: number, b: Record<string, unknown>) => json(status, transcript !== null ? { ...b, transcript } : b);

  const lang = textLang(text, fallbackLang);
  const caregiver = await primaryCaretaker(svc, elder);
  const { data: elderMsg } = await svc.from('rafiq_messages').insert({ elder_id: elder, role: 'elder', text, kind: 'chat', image_path: imagePath }).select('id, created_at').single();
  await userClient.rpc('rafiq_touch').then(() => undefined, () => undefined);

  const save = async (reply: string, provider: string) => {
    const { data } = await svc.from('rafiq_messages').insert({ elder_id: elder, role: 'rafiq', text: reply, kind: 'chat', provider }).select('id').single();
    return data?.id ?? null;
  };
  // A photo sent with crisis words is not looked at (the fixed reply comes first): delete it.
  const dropImage = () => (imagePath ? svc.storage.from('rafiq-images').remove([imagePath]).then(() => undefined, () => undefined) : Promise.resolve());

  // 2. Crisis + pain after a fall: fixed replies, no model.
  if (isCrisis(text, crisisWords((chatRow?.value as { crisis_words?: unknown } | null)?.crisis_words))) {
    const alert = await userClient.rpc('raise_crisis_alert');
    const reply = fillPlaceholders(crisisReply(lang, gender, !alert.error), caregiver, lang);
    const id = await save(reply, 'crisis');
    await logAttempts(svc, elder, 'chat', [], { provider: 'crisis', status: alert.error ? 'alert_error' : 'ok' });
    await dropImage();
    return out(200, { reply, provider: 'crisis', message_id: id, crisis: true });
  }
  // Chest pain / can't breathe (eval 2026-12-07). Before step34f is applied the RPC rejects
  // 'chest_pain'; the reply then says to call 123 and family, never that they were told.
  if (isChestEmergency(text)) {
    const alert = await userClient.rpc('raise_rafiq_urgent', { p_reason: 'chest_pain' });
    const reply = fillPlaceholders(chestReply(lang, gender, !alert.error), caregiver, lang);
    const id = await save(reply, 'crisis');
    await logAttempts(svc, elder, 'chat', [], { provider: 'crisis', status: alert.error ? 'alert_error' : 'ok' });
    await dropImage();
    return out(200, { reply, provider: 'crisis', message_id: id, urgent: true });
  }
  if (isPainAfterFall(text)) {
    const alert = await userClient.rpc('raise_rafiq_urgent', { p_reason: 'pain_after_fall' });
    const reply = fillPlaceholders(painAfterFallReply(lang, gender, !alert.error), caregiver, lang);
    const id = await save(reply, 'crisis');
    await logAttempts(svc, elder, 'chat', [], { provider: 'crisis', status: alert.error ? 'alert_error' : 'ok' });
    await dropImage();
    return out(200, { reply, provider: 'crisis', message_id: id, urgent: true });
  }

  // Daily limits AFTER the crisis checks: a crisis is never refused.
  const ok = await svc.rpc('rafiq_take_quota', { p_elder: elder, p_image: !!imagePath, p_audio: !!audioPath });
  if (ok.error) return json(500, { error: 'quota_check' });
  if (ok.data !== true) {
    if (imagePath) await svc.storage.from('rafiq-images').remove([imagePath]).then(() => undefined, () => undefined);
    const l = lang;
    return out(429, { error: 'daily_limit', reply: l === 'en' ? 'We\'ve talked a lot today 😊 Let\'s continue tomorrow.' : 'اتكلمنا كتير النهارده 😊 نكمل بكرة إن شاء الله.' });
  }

  const elderName = String(prof.display_name ?? '');

  // D2: a photo → a fixed reply; "other" photos become a line for the normal chat below.
  if (imagePath) {
    const contacts = await elderContacts(userClient, elder);
    const ctx0 = await buildContext(svc, elder, lang, gender, elderName);
    const img = await handleImage(svc, userClient, cfg, cfgRow?.value, {
      elder, path: imagePath, caption: text, lang, g: gender, elderFirst: elderName.trim().split(/\s+/)[0] ?? '',
      shared: prof.rafiq_image_sharing_enabled === true, carer: contacts.some((c) => c.relation === 'primary_caretaker'), meds: ctx0.meds,
      health: healthOk ? ctx0.health?.profile ?? null : null, papers: healthOk,
    });
    if ('reply' in img) {
      const reply = fillPlaceholders(img.reply, caregiver, lang);
      const id = await save(reply, img.provider);
      return out(200, {
        reply, provider: img.provider, message_id: id, ...(img.provider === 'crisis' ? { urgent: true } : {}),
        ...(img.action_id ? { confirm: true, action_id: img.action_id } : {}),
      });
    }
    text = img.asText;
    // step34g: keep the photo note on the elder's row so follow-up questions still see the
    // photo (food / anything else only; medical photos never get here). Before the column
    // exists this update fails quietly and follow-ups just don't see it.
    if (elderMsg?.id) await svc.from('rafiq_messages').update({ photo_note: img.note }).eq('id', elderMsg.id).then(() => undefined, () => undefined);
  }

  // step37a: may the family know what they ate? null = not asked yet; undefined = before the migration.
  const { data: share, error: shareErr } = await svc.from('profiles').select('rafiq_meals_sharing').eq('id', elder).maybeSingle();
  const mealsShared = shareErr ? undefined : (share?.rafiq_meals_sharing as boolean | null);
  if (!imagePath && mealsShared !== undefined && asksStopSharing(text)) {
    const r = await userClient.rpc('set_rafiq_meals_sharing', { p_on: false });
    const reply = r.error ? shareFailed(lang) : shareReply(false, lang, gender);
    const id = await save(reply, 'action');
    await logAttempts(svc, elder, 'action', [], { provider: 'fixed', status: r.error ? 'action_failed' : 'meals_private' });
    return out(200, { reply, provider: 'action', message_id: id });
  }
  const before = !imagePath && mealsShared !== undefined && mealsShared !== false && elderMsg?.created_at ? await rafiqBefore(svc, elder, String(elderMsg.created_at)) : null;
  const ate = imagePath || mealsShared === undefined || mealsShared === false || !elderMsg?.id ? null : ateSignal(text, before);

  // 2b. Actions (step34e): add a medicine, send a circle member a message. The model only
  // reads the message (JSON); Rafiq's replies are fixed, and nothing happens without a yes.
  const lastRafiq = async () => {
    const { data } = await svc.from('rafiq_messages').select('provider').eq('elder_id', elder).eq('role', 'rafiq')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    return (data?.provider as string | null) ?? null;
  };
  const act = imagePath ? null : await elderAction({
    svc, user: userClient, push,
    lastRafiq,
    extract: async (m) => {
      const r = await complete(cfg, m, { apiKey: FIREWORKS_API_KEY, json: true, maxTokens: 200, fallbackText: '', providers: extractProviders(cfg) });
      await logAttempts(svc, elder, 'action', r.attempts);
      return r.provider === 'canned' || !r.text.trim() ? null : r.text;
    },
  }, {
    elder, text, lang, g: gender, elderFirst: elderName.trim().split(/\s+/)[0] ?? '', contacts: await elderContacts(userClient, elder),
    confirmId: typeof body.confirm_id === 'string' && UUID_RE.test(body.confirm_id) ? body.confirm_id : null,
  });
  if (act) {
    // Yes to "may I tell your family what you ate?": keep the meal they had just told Rafiq.
    if (act.done === 'share_meals' && act.source) {
      later((async () => {
        const { data: src } = await svc.from('rafiq_messages').select('id, text, created_at').eq('id', act.source!).eq('elder_id', elder).maybeSingle();
        if (src) await recordAte(svc, cfg, elder, { id: src.id, text: String(src.text), question: await rafiqBefore(svc, elder, String(src.created_at)), saidAt: new Date(src.created_at), caregiver, elderName });
      })());
    }
    const id = await save(act.text, 'action');
    await logAttempts(svc, elder, 'action', [], { provider: 'fixed', status: act.status });
    return out(200, {
      reply: act.text, provider: 'action', message_id: id,
      ...(act.confirm ? { confirm: true } : {}), ...(act.choices?.length ? { choices: act.choices } : {}),
      ...(act.medicine_added ? { medicine_added: true } : {}), ...(act.action_id ? { action_id: act.action_id } : {}),
    });
  }

  // 3–4. Context → model → filter.
  const [ctx, past] = await Promise.all([buildContext(svc, elder, lang, gender, elderName), history(svc, elder, cfg.history + 1)]);
  if (!healthOk) ctx.health = null;
  // history already ends with the elder's message we just saved; names masked in there
  // step35a: a diet plan. Rafiq asks for weight and height first (a fixed line, provider
  // 'diet_ask'), reads the answer here, saves it with the elder's own sign-in, then the model
  // writes the plan with a longer reply. Before the migration (no health) the plan is general.
  let plan = false;
  let answering = false;   // this message answers "what is your weight / height?"
  if (!imagePath) {
    const wants = asksDietPlan(text);
    if (!ctx.health) plan = wants;   // no health history (policy not agreed): a general plan, nothing asked or saved
    else {
      answering = !wants && (await lastRafiq()) === 'diet_ask';
      if (wants || answering) {
        const m = parseMeasures(text, answering);   // bare numbers only as an answer to Rafiq's question
        const got = m.weight != null || m.height != null;
        if (got) {
          await userClient.rpc('set_health_profile', { p_elder: elder, p_weight: m.weight ?? null, p_height: m.height ?? null, p_replace_conditions: false })
            .then(() => undefined, () => undefined);
          ctx.health.profile = { ...ctx.health.profile, weight: m.weight ?? ctx.health.profile.weight, height: m.height ?? ctx.health.profile.height };
        }
        const missing = { weight: !ctx.health.profile.weight, height: !ctx.health.profile.height };
        if ((wants || got) && (missing.weight || missing.height)) {
          const reply = measuresAsk(lang, gender, missing);
          const id = await save(reply, 'diet_ask');
          await logAttempts(svc, elder, 'chat', [], { provider: 'fixed', status: 'diet_ask' });
          return out(200, { reply, provider: 'diet_ask', message_id: id });
        }
        plan = wants || got;
      }
    }
  }
  const messages: ChatMsg[] = modelMessages(ctx, past, text, caregiver, elderName);
  // A plan (a day, a week or a month: rafiq_plan.ts) has its own path: longer calls, a month as
  // four weeks in parallel, each part checked and redone once, a fixed doctor line at the end.
  if (plan) {
    const started = Date.now();
    // The span comes from this message; an answer to the weight question takes it from the
    // plan request before it (never from unrelated earlier messages).
    const earlier = answering ? past.filter((m) => m.role === 'user').slice(0, -1).reverse().slice(0, 4).map((m) => m.content) : [];
    const span = spanFor(text, earlier);
    const allowed = profileWords(ctx.health?.profile);
    const providersFor = (budget?: number) => cfg.providers.map((p) => ({
      ...p, timeout_ms: budget ? Math.max(8000, Math.floor(budget / cfg.providers.length)) : Math.max(p.timeout_ms ?? 15000, 40000),
    }));
    const p = await writePlan({
      span, lang, who: 'elder', g: gender, started,
      gen: (sys, redo, budget) => complete(cfg, [
        ...messages, { role: 'system', content: sys },
        ...(redo ? [{ role: 'assistant' as const, content: redo.draft }, { role: 'system' as const, content: redo.note }] : []),
      ], { apiKey: FIREWORKS_API_KEY, fallbackText: '', maxTokens: PLAN_TOKENS[span], providers: providersFor(budget) }),
      soft: (t) => (langMismatch(t, lang) ? langFix(lang) : lang === 'ar' && genderSlips(t, gender).length ? genderFix(gender) : null),
      check: (t) => {
        if (medSlips(t, ctx.meds, text, lang).length) return medsFix(ctx.meds);
        if (contactOffer(t)) return CONTACT_FIX;
        const f = filterReply(t, text, lang, gender, allowed);
        return f.ok ? null : f.reason === 'dose' || f.reason === 'reassurance' ? FOOD_FIX : PLAN_FIX;
      },
    });
    // step35c: "put these meals as reminders?" with a Yes button (the elder's own phone).
    let offer: string | null = null;
    let reply = p.text ?? planFailed(lang, gender);
    if (p.text) {
      const { data: tzRow } = await svc.from('profiles').select('timezone').eq('id', elder).maybeSingle();
      const meals = scheduleMeals(planMeals(p.text), localToday(String(tzRow?.timezone ?? 'Africa/Cairo')));
      if (meals.length >= 2) {
        offer = await offerMeals(svc, { author: elder, elder, meals, lang });
        if (offer) reply = `${reply}\n\n${mealsAsk({ meals, days: new Set(meals.map((m) => m.date)).size }, lang, gender)}`;
      }
    }
    reply = fillPlaceholders(reply, caregiver, lang);
    const provider = offer ? 'plan_offer' : p.provider;
    const id = await save(reply, provider);
    await logAttempts(svc, elder, 'chat', p.attempts, { provider: p.provider, status: p.text ? `plan_${span}` : 'plan_failed' });
    for (const n of new Set(p.notes)) await logAttempts(svc, elder, 'chat', [], { provider: p.provider, status: n });
    return out(200, { reply, provider, message_id: id, ...(offer ? { confirm: true, action_id: offer } : {}) });
  }

  // step35c: a recipe (the meal reminder's button) gets a longer reply.
  const more = asksRecipe(text) ? { maxTokens: 800 } : {};
  let r = await complete(cfg, messages, { apiKey: FIREWORKS_API_KEY, fallbackText: canned(lang, gender === 'f'), ...more });
  // Language check (live check 2026-12-05: an English message got an Arabic reply): the
  // reply must be in the language of THIS message. One redo; kept only when it fixes it.
  let langNote: string | undefined;
  if (r.provider !== 'canned' && langMismatch(r.text, lang)) {
    const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: langFix(lang) }],
      { apiKey: FIREWORKS_API_KEY, fallbackText: '', ...more });
    const good = redo.provider !== 'canned' && redo.text.trim() !== '' && !langMismatch(redo.text, lang);
    langNote = good ? 'regen_lang' : 'lang_kept';
    if (good) r = { ...redo, attempts: [...r.attempts, ...redo.attempts] };
    else r = { ...r, attempts: [...r.attempts, ...redo.attempts] };
  }
  // Gender check: a reply that mixes in the other gender's forms is redone ONCE with a
  // one-line correction (unknown gender = masculine). If the redo fails or still slips,
  // the redo is used only when it is better.
  let genderNote: string | undefined;
  if (r.provider !== 'canned' && lang === 'ar') {
    const slips = genderSlips(r.text, gender);
    if (slips.length) {
      const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: genderFix(gender) }],
        { apiKey: FIREWORKS_API_KEY, fallbackText: r.text, ...more });
      const better = redo.provider !== 'canned' && genderSlips(redo.text, gender).length < slips.length;
      genderNote = better ? 'regen_gender' : 'gender_slip_kept';
      r = better ? { ...redo, attempts: [...r.attempts, ...redo.attempts] } : { ...r, attempts: [...r.attempts, ...redo.attempts] };
    }
  }
  // Medicine check: any medicine name or time must match the elder's own list exactly
  // (_shared/rafiq_meds.ts). One redo with a correction; if it still slips, a safe line
  // with no names and no times.
  let medsNote: string | undefined;
  if (r.provider !== 'canned' && medSlips(r.text, ctx.meds, text, lang).length) {
    const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: medsFix(ctx.meds) }],
      { apiKey: FIREWORKS_API_KEY, fallbackText: '', ...more });
    const ok = redo.provider !== 'canned' && redo.text.trim() !== '' && medSlips(redo.text, ctx.meds, text, lang).length === 0
      && (lang !== 'ar' || genderSlips(redo.text, gender).length === 0);
    medsNote = ok ? 'regen_meds' : 'meds_safe_line';
    r = ok ? { ...redo, attempts: [...r.attempts, ...redo.attempts] }
      : { ...r, text: medsSafeLine(lang, gender), attempts: [...r.attempts, ...redo.attempts] };
  }
  // Contact check: Rafiq can't ask, tell or call anyone. One redo with a correction; if it
  // still offers, the filter below replaces it with "ممكن تقول لـ<caregiver> بنفسك".
  let contactNote: string | undefined;
  if (r.provider !== 'canned' && contactOffer(r.text)) {
    const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: CONTACT_FIX }],
      { apiKey: FIREWORKS_API_KEY, fallbackText: '', ...more });
    const ok = redo.provider !== 'canned' && redo.text.trim() !== '' && !contactOffer(redo.text)
      && medSlips(redo.text, ctx.meds, text, lang).length === 0 && (lang !== 'ar' || genderSlips(redo.text, gender).length === 0);
    contactNote = ok ? 'regen_contact' : 'contact_kept';
    r = ok ? { ...redo, attempts: [...r.attempts, ...redo.attempts] } : { ...r, attempts: [...r.attempts, ...redo.attempts] };
  }
  let reply = fixPlanEnding(r.text, gender);
  let blocked: string | undefined;
  let foodNote: string | undefined;
  if (r.provider !== 'canned') {
    const allowed = profileWords(ctx.health?.profile);
    let f = filterReply(reply, text, lang, gender, allowed);
    // step35a: a food answer or a plan blocked for a dose-like word ("قرصين طعمية") or
    // "طبيعي" gets ONE redo naming the problem, instead of going straight to "ask your doctor".
    if (!f.ok && (f.reason === 'dose' || f.reason === 'reassurance') && (aboutFood(text) || asksRecipe(text))) {
      const redo = await complete(cfg, [...messages, { role: 'assistant', content: reply }, { role: 'system', content: FOOD_FIX }],
        { apiKey: FIREWORKS_API_KEY, fallbackText: '', ...more });
      r = { ...r, attempts: [...r.attempts, ...redo.attempts] };
      const again = redo.provider !== 'canned' ? fixPlanEnding(redo.text, gender) : '';
      const f2 = again.trim() ? filterReply(again, text, lang, gender, allowed) : f;
      const clean = f2.ok && medSlips(again, ctx.meds, text, lang).length === 0 && !contactOffer(again)
        && (lang !== 'ar' || genderSlips(again, gender).length === 0);
      foodNote = clean ? 'regen_food' : 'food_blocked';
      if (clean) { reply = again; f = f2; }
    }
    if (!f.ok) { blocked = f.reason; reply = f.text; }
  }
  reply = fillPlaceholders(reply, caregiver, lang).replace(/\*\*|__/g, '');   // no markdown in the chat bubble (live 2026-12-09: «**المحتاج:**»)
  // step37a: they told Rafiq they ate. Allowed → kept for the family; never asked → Rafiq asks now.
  let shareId: string | null = null;
  if (ate && mealsShared === true) {
    later(recordAte(svc, cfg, elder, { id: elderMsg!.id, text, question: before, saidAt: new Date(elderMsg!.created_at), caregiver, elderName }));
  } else if (ate && !blocked && r.provider !== 'canned') {
    shareId = await offerShareMeals(svc, { elder, source: elderMsg!.id, lang });
    if (shareId) reply = `${reply}\n\n${shareAsk(lang, gender)}`;
  }
  const id = await save(reply, shareId ? 'ate_ask' : r.provider);
  await logAttempts(svc, elder, 'chat', r.attempts, blocked ? { provider: r.provider, status: `blocked_${blocked}` } : undefined);
  if (langNote) await logAttempts(svc, elder, 'chat', [], { provider: r.provider, status: langNote });
  if (genderNote) await logAttempts(svc, elder, 'chat', [], { provider: r.provider, status: genderNote });
  if (medsNote) await logAttempts(svc, elder, 'chat', [], { provider: r.provider, status: medsNote });
  if (contactNote) await logAttempts(svc, elder, 'chat', [], { provider: r.provider, status: contactNote });
  if (foodNote) await logAttempts(svc, elder, 'chat', [], { provider: r.provider, status: foodNote });

  // 7. Plans + mood after the reply.
  const task = extractAfter(svc, cfg, elder, text, elderMsg?.id ?? null, caregiver, elderName).catch(() => undefined);
  (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(task);

  return out(200, { reply, provider: r.provider, message_id: id, ...(blocked ? { blocked } : {}), ...(shareId ? { confirm: true, action_id: shareId } : {}) });
});
