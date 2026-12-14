// rafiq-family-chat (verify_jwt: true). Rafiq chat for CAREGIVERS (step34d): the elder's
// medicines and readings, plus a photo the caregiver sends (step34g). Never doctors.
// Design: docs/rafiq-family-chat.md, docs/rafiq-chat-design.md §7.
//
//   POST { elder_id, text?, image_b64? } → { reply, provider, blocked? }
//
// Photos (step34g): base64 JPEG ≤ 3 MB in the request, never stored. One vision call
// (_shared/rafiq_vision.ts). Medical photos get fixed caregiver replies (nothing saved to the
// elder's file, nobody told); an emergency photo gets the urgent reply (no alert). Food /
// anything else: the description + the photo's words go to the model, and that note is kept
// on the caregiver's own row (photo_note) so follow-up questions still see it. With a photo
// there is no "tell him …" action, so words in a photo can never send anything.
//   POST { warmup: true }     → { warm: true }
//
//   1. rafiq_family_llm_status(elder) with the CALLER's JWT: a family member with
//      can_read_health in that elder's circle, the elder said yes (with the family line),
//      the caregiver said yes, test accounts only, switches on. That RPC is the only
//      permission check, so nothing here trusts elder_id before it passes.
//   2. Fixed replies, no model: crisis words / a fall with pain (call 123 + the elder; no
//      alert, those come from the elder's own phone), and "what did he tell Rafiq?" (the
//      elder's chat is private).
//   3. Quota per caregiver (rafiq_take_quota with the caregiver's id, never the elder's).
//   4. Context = medicines, today's doses, readings, Rafiq ML (_shared/rafiq_family.ts);
//      names masked. DeepSeek → GLM. If both fail: 503, and the phone answers with the
//      rule-based Rafiq instead (nothing saved).
//   5. Checks: medicine names/times (one redo, then a safe line), contact offers (one redo),
//      the filter (+ "he told me…"). Both messages saved in rafiq_family_messages.
//
// Mood (2026-12-13): "is he happy?" / "how is he?" → the elder's own answer to the daily mood
// question, only when the elder shares it, read with the CAREGIVER's sign-in
// (_shared/rafiq_family_mood.ts). The model writes <mood>; the app fills it in, so the mood is
// never sent to the model. "How was his week?" / "yesterday?" the same way: <week> / <yesterday>,
// counted by the app (_shared/rafiq_family_past.ts).
//
// Never reads the elder's chat, plans, files or what Rafiq noticed in the chat. Writes to the elder's side only one
// thing, in _shared/rafiq_actions_run.ts: a message the caregiver confirmed (kind 'relay',
// step34e) + its push. Never rafiq_touch or any alert.
// Logs: provider, model, latency, tokens, status. Never text.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { type Gender, type Lang, crisisWords, isCrisis, langFix, langMismatch, textLang } from '../_shared/crisis.ts';
import { type Attempt, complete, mergeLlmConfig } from '../_shared/llm.ts';
import { contactOffer } from '../_shared/rafiqSafety.ts';
import { medSlips, medsFix } from '../_shared/rafiq_meds.ts';
import {
  FAMILY_CONTACT_FIX, asksElderChat, buildFamilyContext, chatPrivateReply, familyFilter, familyHistory, familyMedsSafeLine, familyMessages, familyUrgentReply, fillFamily,
  cairoDay, isFamilyEmergency,
} from '../_shared/rafiq_family.ts';
import { asksFamilyMood, familyMood, hasMoodSlot, moodReply, putMood, withoutMoodSlot } from '../_shared/rafiq_family_mood.ts';
import { asksAte, ateReply, familyAte, hasAteSlot, putAte, withoutAteSlot } from '../_shared/rafiq_ate.ts';
import { PAST_SLOTS, familyPast, pastReport, pastSpan, putPast } from '../_shared/rafiq_family_past.ts';
import { familyAction, offerCondition, offerMeals } from '../_shared/rafiq_actions_run.ts';
import { mealsAsk } from '../_shared/rafiq_actions.ts';
import { localToday, planMeals, scheduleMeals } from '../_shared/rafiq_meals.ts';
import { FOOD_FIX, type HealthProfile, agreedToHealth, asksDietPlan, healthFromRow, profileWords } from '../_shared/rafiq_health.ts';
import { PLAN_FIX, PLAN_TOKENS, spanFor, writePlan } from '../_shared/rafiq_plan.ts';
import {
  type LabValue, type Paper, type Xray, compareLabs, familyImageReply, filedPaper, paperReply, paperSummary, familyPhotoFailed, jpegB64, labCompareSummary, labSummary, photoNote, storedLabValues,
  withPhotoNote, xraySummary,
} from '../_shared/rafiq_media.ts';
import { matchMedicine } from '../_shared/rafiq_meds.ts';
import { seePhoto } from '../_shared/rafiq_vision.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const FIREWORKS_API_KEY = Deno.env.get('FIREWORKS_API_KEY');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function genderOf(g: string | null | undefined): Gender {
  const s = (g ?? '').toLowerCase();
  if (['f', 'female'].includes(s)) return 'f';
  if (['m', 'male'].includes(s)) return 'm';
  return null;
}
const first = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0] ?? '';

/** Internal push (notify-fanout, service role). */
async function push(body: Record<string, unknown>) {
  await fetch(`${SUPABASE_URL}/functions/v1/notify-fanout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE}`, apikey: SERVICE_ROLE, 'Content-Type': 'application/json', 'x-salem-system-call': '1' },
    body: JSON.stringify(body),
  }).then(() => undefined, () => undefined);
}

async function log(svc: SupabaseClient, elder: string, attempts: Attempt[], extra?: string, provider = 'fixed') {
  const rows = attempts.map((a) => ({ elder_id: elder, purpose: 'family_chat', provider: a.provider, model: a.model, latency_ms: a.latency_ms, tokens_in: a.tokens_in, tokens_out: a.tokens_out, status: a.status, error: a.error ?? null }));
  if (extra) rows.push({ elder_id: elder, purpose: 'family_chat', provider, model: null as unknown as string, latency_ms: 0, tokens_in: null, tokens_out: null, status: extra, error: null });
  if (rows.length) await svc.from('rafiq_llm_log').insert(rows).then(() => undefined, () => undefined);
}

/** A caregiver's lab / X-ray photo → the elder's medical file (rafiq-images + rafiq_medical_files),
 *  the same place the elder's own photos go, with "Sent by <caregiver>" on the summary. The upload
 *  is removed again if the row can't be saved. Never throws. */
async function saveToElderFile(svc: SupabaseClient, o: { elder: string; image: string; kind: 'lab' | 'xray'; lab: LabValue[]; xray?: Xray | null; by: string }) {
  const out = { ok: false, cmp: null as ReturnType<typeof compareLabs>, prevDay: { en: '', ar: '' } };
  try {
    const path = `${o.elder}/family-${crypto.randomUUID()}.jpg`;
    const bytes = Uint8Array.from(atob(o.image), (c) => c.charCodeAt(0));
    const up = await svc.storage.from('rafiq-images').upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
    if (up.error) return out;
    if (o.kind === 'lab') {
      const prev = await svc.from('rafiq_medical_files').select('lab_values, created_at').eq('elder_id', o.elder).eq('kind', 'lab')
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!prev.error && prev.data) {
        out.cmp = compareLabs(o.lab, storedLabValues((prev.data as { lab_values?: unknown }).lab_values));
        const d = new Date(String((prev.data as { created_at: string }).created_at));
        out.prevDay = {
          en: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' }),
          ar: d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }),
        };
      }
    }
    const by = { en: o.by ? `Sent by ${o.by}.\n` : 'Sent by a family member.\n', ar: o.by ? `بعتها ${o.by}.\n` : 'بعتها حد من العيلة.\n' };
    const row: Record<string, unknown> = {
      elder_id: o.elder, kind: o.kind, image_path: path,
      summary_en: by.en + (o.kind === 'lab' ? labSummary(o.lab, 'en') + (out.cmp ? `\n${labCompareSummary(out.cmp, 'en', out.prevDay.en)}` : '') : xraySummary('en', o.xray)),
      summary_ar: by.ar + (o.kind === 'lab' ? labSummary(o.lab, 'ar') + (out.cmp ? `\n${labCompareSummary(out.cmp, 'ar', out.prevDay.ar)}` : '') : xraySummary('ar', o.xray)),
    };
    let ins = await svc.from('rafiq_medical_files').insert(o.kind === 'lab' ? { ...row, lab_values: o.lab.map(({ test, value, unit, flag }) => ({ test, value, unit, flag })) } : row);
    if (ins.error && o.kind === 'lab') ins = await svc.from('rafiq_medical_files').insert(row);
    if (ins.error) { await svc.storage.from('rafiq-images').remove([path]).then(() => undefined, () => undefined); return out; }
    out.ok = true;
  } catch { /* the caregiver still gets the reading */ }
  return out;
}

/** step35a: the elder's health history + the lab's marks on the latest result, read with the
 *  CAREGIVER's own sign-in, so RLS decides (has_perm health; files only when the elder shares
 *  images). null before the migration or without permission to read it. */
async function familyHealth(user: SupabaseClient, elder: string): Promise<{ profile: HealthProfile; labs: { test: string; flag: 'high' | 'low' }[]; labDay: string } | null> {
  const [h, lab] = await Promise.all([
    user.from('elder_health_profiles').select('conditions, other_conditions, allergies, weight_kg, height_cm').eq('elder_id', elder).maybeSingle(),
    user.from('rafiq_medical_files').select('lab_values, created_at').eq('elder_id', elder).eq('kind', 'lab').order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (h.error) return null;
  const l = lab.error ? null : (lab.data as { lab_values?: unknown; created_at?: string } | null);
  return {
    profile: healthFromRow(h.data),
    labs: storedLabValues(l?.lab_values).map(({ test, flag }) => ({ test, flag })),
    labDay: l?.created_at ? cairoDay(new Date(l.created_at)) : '',
  };
}

/** step35a: a caregiver's medical paper → the elder's file as 'document' ("Sent by …"). */
async function saveDocToElderFile(svc: SupabaseClient, o: { elder: string; image: string; paper: Paper; by: string }): Promise<boolean> {
  try {
    const path = `${o.elder}/family-${crypto.randomUUID()}.jpg`;
    const bytes = Uint8Array.from(atob(o.image), (c) => c.charCodeAt(0));
    const up = await svc.storage.from('rafiq-images').upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
    if (up.error) return false;
    const by = { en: o.by ? `Sent by ${o.by}. ` : 'Sent by a family member. ', ar: o.by ? `بعتها ${o.by}. ` : 'بعتها حد من العيلة. ' };
    const ins = await svc.from('rafiq_medical_files').insert({
      elder_id: o.elder, kind: 'document', image_path: path, summary_en: by.en + paperSummary(o.paper, 'en'), summary_ar: by.ar + paperSummary(o.paper, 'ar'),
    });
    if (ins.error) { await svc.storage.from('rafiq-images').remove([path]).then(() => undefined, () => undefined); return false; }
    return true;
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return json(401, { error: 'unauthorized' });
  let body: { elder_id?: unknown; text?: unknown; warmup?: unknown; confirm_id?: unknown; image_b64?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: 'bad_json' }); }
  if (body?.warmup === true) return json(200, { warm: true });

  const userClient = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u } = await userClient.auth.getUser(auth.slice(7));
  const me = u?.user?.id;
  if (!me) return json(401, { error: 'unauthorized' });
  const elder = typeof body.elder_id === 'string' && UUID.test(body.elder_id) ? body.elder_id : null;
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1000) : '';   // the caption, when there is a photo
  const hasImage = body.image_b64 !== undefined && body.image_b64 !== null;
  if (!elder || (!text && !hasImage)) return json(400, { error: 'bad_request' });

  // 1. The gate (caller's JWT). Nothing about this elder is read before it passes.
  const st = await userClient.rpc('rafiq_family_llm_status', { p_elder: elder });
  const s = st.data as { available?: boolean; enabled?: boolean } | null;
  if (st.error || !s?.available) return json(403, { error: 'not_available' });
  if (!s.enabled) return json(403, { error: 'no_consent' });
  const image = hasImage ? jpegB64(body.image_b64) : null;
  if (hasImage && !image) return json(415, { error: 'bad_image' });

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const [{ data: meProf }, { data: elderProf }, { data: cfgRow }, { data: chatRow }] = await Promise.all([
    svc.from('profiles').select('display_name, preferred_locale').eq('id', me).maybeSingle(),
    svc.from('profiles').select('display_name, gender, preferred_locale').eq('id', elder).maybeSingle(),
    svc.from('app_config').select('value').eq('key', 'rafiq_llm').maybeSingle(),
    svc.from('app_config').select('value').eq('key', 'rafiq_chat').maybeSingle(),
  ]);
  const cfg = mergeLlmConfig(cfgRow?.value);
  // step35a: the elder's health history and medical papers only when BOTH the caregiver and the
  // elder agreed to the policy that describes them (HEALTH_POLICY).
  const elderUser = await svc.auth.admin.getUserById(elder).then((r) => r.data?.user ?? null, () => null);
  const healthOk = agreedToHealth(u?.user?.user_metadata) && agreedToHealth(elderUser?.user_metadata);
  const histN = Math.max(0, Math.min(20, Number((cfgRow?.value as { family?: { history?: number } } | null)?.family?.history ?? 8)));
  const lang: Lang = textLang(text, String(meProf?.preferred_locale ?? 'ar').startsWith('en') ? 'en' : 'ar');   // a caption-less photo: the app's language
  const g = genderOf(elderProf?.gender);
  const elderName = String(elderProf?.display_name ?? '');
  const meName = String(meProf?.display_name ?? '');
  const fill = (t: string) => fillFamily(t, first(elderName), first(meName), lang);

  let note: string | null = null;   // step34g: the photo note, food / anything else only
  const saveBoth = async (reply: string, provider: string) => {
    // Two statements, not one: one insert gives both rows the same created_at (see chronological).
    // photo_note only when there is one, and the row is saved without it if the column isn't
    // there yet (step34g not applied), so the caregiver's message is never lost.
    const row: Record<string, unknown> = { author_id: me, elder_id: elder, role: 'caregiver', text };
    const ins = await svc.from('rafiq_family_messages').insert(note ? { ...row, photo_note: note } : row);
    if (ins.error && note) await svc.from('rafiq_family_messages').insert(row);
    await svc.from('rafiq_family_messages').insert({ author_id: me, elder_id: elder, role: 'rafiq', text: reply, provider });
  };

  // 2. Fixed replies.
  if (isCrisis(text, crisisWords((chatRow?.value as { crisis_words?: unknown } | null)?.crisis_words)) || isFamilyEmergency(text)) {
    const reply = fill(familyUrgentReply(lang, g));
    await saveBoth(reply, 'fixed');
    await log(svc, elder, [], 'urgent');
    return json(200, { reply, provider: 'fixed', urgent: true });
  }
  if (asksElderChat(text) && !asksAte(text)) {   // «هو قال لرفيق إنه كل؟»: that one fact, if the elder allowed it
    const reply = fill(chatPrivateReply(lang, g));
    await saveBoth(reply, 'fixed');
    await log(svc, elder, [], 'elder_chat_refused');
    return json(200, { reply, provider: 'fixed' });
  }

  // 3. Quota, per caregiver (a photo also counts against the daily photo limit).
  const ok = await svc.rpc('rafiq_take_quota', { p_elder: me, p_image: !!image, p_audio: false });
  if (ok.error) return json(500, { error: 'quota_check' });
  if (ok.data !== true) {
    return json(429, { error: 'daily_limit', reply: lang === 'en' ? 'That\'s a lot of questions for today 😊 Let\'s continue tomorrow.' : 'كفاية أسئلة النهارده 😊 نكمل بكرة إن شاء الله.' });
  }

  // 3a. A photo (step34g): medical → a fixed reply; food / anything else → words for the model.
  let ask = text;   // what the model gets for this turn
  if (image) {
    const r = await seePhoto(cfg, cfgRow?.value, FIREWORKS_API_KEY, image, text);
    await log(svc, elder, r.attempts);
    const v = r.v;
    if (!v) {
      const reply = familyPhotoFailed(lang);
      await saveBoth(reply, 'vision_failed');
      await log(svc, elder, [], 'vision_unparsed', r.provider);
      return json(200, { reply, provider: 'vision_failed' });
    }
    if (v.kind === 'emergency') {
      const reply = fill(familyUrgentReply(lang, g));
      await saveBoth(reply, 'fixed');
      await log(svc, elder, [], 'urgent_photo');
      return json(200, { reply, provider: 'fixed', urgent: true });
    }
    if (v.kind === 'medical_paper' && healthOk) {
      // step35a: read it (fixed template), file it, and — for the elder or the primary caretaker
      // only — offer to add a diagnosis the paper writes to the elder's health history.
      const p: Paper = v.paper ?? { type: 'report', medicines: [], diagnoses: [], reading: null, summary_en: null, summary_ar: null };
      const file = filedPaper(p);   // a leaflet or a meter's screen is read, not filed
      const [filed, health, can] = await Promise.all([
        file ? saveDocToElderFile(svc, { elder, image, paper: p, by: first(meName) }) : Promise.resolve(false),
        familyHealth(userClient, elder),
        userClient.rpc('can_manage_medicines', { p_elder_id: elder }),
      ]);
      const h = health?.profile;
      const dx = h && file && can.data === true ? p.diagnoses.find((d) => !((d.key && (h.conditions as string[]).includes(d.key))
        || [d.en, d.ar].some((x) => x && h.other.toLowerCase().includes(x.toLowerCase())))) : undefined;
      const label = dx ? (lang === 'en' ? dx.en : dx.ar) : null;
      const actionId = dx && label ? await offerCondition(svc, { author: me!, elder, condition: dx.key ?? label, label, lang, family: true }) : null;
      const reply = fill(paperReply(p, { lang, g, saved: filed, offer: actionId ? label : null, family: true }));
      await saveBoth(reply, actionId ? 'paper_offer' : 'vision');
      await log(svc, elder, [], filed ? 'filed_document' : file ? 'file_failed' : 'paper_read', 'vision');
      return json(200, { reply, provider: actionId ? 'paper_offer' : 'vision', ...(actionId ? { confirm: true, action_id: actionId } : {}) });
    }
    if (v.kind !== 'food' && v.kind !== 'other') {
      let med: { name: string; times: string[] } | null = null;
      if (v.kind === 'medicine_box' && v.medicine_name) {
        const ctx0 = await buildFamilyContext(svc, elder, lang, g, elderName);
        med = matchMedicine(v.medicine_name, ctx0.meds);
      }
      let reply = fill(familyImageReply(v.kind, { lang, g, med, lab: v.lab_values, xray: v.xray }));
      // Adam 2026-12-08: a caregiver's lab result or X-ray goes into the elder's file too
      // (marked as sent by this caregiver), compared with the previous lab result.
      if (v.kind === 'lab' || v.kind === 'xray') {
        const filed = await saveToElderFile(svc, { elder, image, kind: v.kind, lab: v.lab_values, xray: v.xray, by: first(meName) });
        if (filed.cmp) reply += `\n\n${labCompareSummary(filed.cmp, lang, lang === 'en' ? filed.prevDay.en : filed.prevDay.ar)}`;
        if (filed.ok) reply += fill(lang === 'en' ? '\n\nI saved it in <name>\'s file (Lab results & X-rays).' : '\n\nحفظتها في ملف <name> (التحاليل والأشعة).');
        await log(svc, elder, [], filed.ok ? `filed_${v.kind}` : 'file_failed', 'vision');
      }
      await saveBoth(reply, 'vision');
      await log(svc, elder, [], `photo_${v.kind}`, 'vision');
      return json(200, { reply, provider: 'vision' });
    }
    note = photoNote(v.describe, lang, v.text ?? null);
    ask = withPhotoNote(text, note);
  }

  // 3b. "Tell him / remind her …" (step34e): after the caregiver's yes, the words go into the
  // elder's Rafiq chat as "<caregiver> says: …" with a push. Fixed replies; the model only
  // reads the message (JSON). Never with a photo: words in a photo must not send anything.
  const act = image ? null : await familyAction({
    svc, user: userClient, push,
    lastRafiq: async () => {
      const { data } = await svc.from('rafiq_family_messages').select('provider').eq('author_id', me).eq('elder_id', elder).eq('role', 'rafiq')
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      return (data?.provider as string | null) ?? null;
    },
    extract: async (m) => {
      const r = await complete(cfg, m, { apiKey: FIREWORKS_API_KEY, json: true, maxTokens: 200, fallbackText: '' });
      await log(svc, elder, r.attempts);
      return r.provider === 'canned' || !r.text.trim() ? null : r.text;
    },
  }, {
    me, meFirst: first(meName), elder, elderFirst: first(elderName), text, lang,
    elderLang: String(elderProf?.preferred_locale ?? 'ar').startsWith('en') ? 'en' : 'ar',
    confirmId: typeof body.confirm_id === 'string' && UUID.test(body.confirm_id) ? body.confirm_id : null,
  });
  if (act) {
    await saveBoth(act.text, 'action');
    await log(svc, elder, [], act.status);
    return json(200, { reply: act.text, provider: 'action', ...(act.confirm ? { confirm: true } : {}), ...(act.action_id ? { action_id: act.action_id } : {}) });
  }

  // 4. Context → model.
  const [ctx, past, health] = await Promise.all([buildFamilyContext(svc, elder, lang, g, elderName), familyHistory(svc, me, elder, histN), healthOk ? familyHealth(userClient, elder) : Promise.resolve(null)]);
  ctx.health = health;
  const plan = !image && (asksDietPlan(ask) || /(نظام|جدول|برنامج) (اكل|أكل|غذائي)|رجيم|دايت|diet|meal plan/i.test(ask));
  const messages = familyMessages(ctx, past, ask, meName, elderName);
  // A meal plan for a day, a week or a month (rafiq_plan.ts): its own path, like the elder's.
  if (plan) {
    const started = Date.now();
    const span = spanFor(ask);   // the family side never asks weight first: the span is in the question
    const allowed = profileWords(ctx.health?.profile);
    const providersFor = (budget?: number) => cfg.providers.map((p) => ({
      ...p, timeout_ms: budget ? Math.max(8000, Math.floor(budget / cfg.providers.length)) : Math.max(p.timeout_ms ?? 15000, 40000),
    }));
    const p = await writePlan({
      span, lang, who: 'family', g, started,
      gen: (sys, redo, budget) => complete(cfg, [
        ...messages, { role: 'system', content: sys },
        ...(redo ? [{ role: 'assistant' as const, content: redo.draft }, { role: 'system' as const, content: redo.note }] : []),
      ], { apiKey: FIREWORKS_API_KEY, fallbackText: '', maxTokens: PLAN_TOKENS[span], providers: providersFor(budget) }),
      soft: (t) => (langMismatch(t, lang) ? langFix(lang) : null),
      check: (t) => {
        if (medSlips(t, ctx.meds, ask, lang).length) return medsFix(ctx.meds);
        if (contactOffer(t)) return FAMILY_CONTACT_FIX;
        const f = familyFilter(t, ask, lang, g, allowed);
        return f.ok ? null : f.reason === 'dose' || f.reason === 'reassurance' ? FOOD_FIX : PLAN_FIX;
      },
    });
    if (!p.text) {
      await log(svc, elder, p.attempts, 'plan_failed', p.provider);
      return json(503, { error: 'model_unavailable' });
    }
    // step35c: the primary caretaker may put the meals as reminders on the elder's phone (Yes button).
    let offer: string | null = null;
    let text2 = p.text;
    const { data: manages } = await userClient.rpc('can_manage_medicines', { p_elder_id: elder });
    if (manages === true) {
      const { data: tzRow } = await svc.from('profiles').select('timezone').eq('id', elder).maybeSingle();
      const meals = scheduleMeals(planMeals(p.text), localToday(String(tzRow?.timezone ?? 'Africa/Cairo')));
      if (meals.length >= 2) {
        offer = await offerMeals(svc, { author: me!, elder, meals, lang, family: true });
        if (offer) text2 = `${text2}\n\n${mealsAsk({ meals, days: new Set(meals.map((m) => m.date)).size, family: true }, lang, null, '<name>')}`;
      }
    }
    const reply = fill(text2);
    const provider = offer ? 'plan_offer' : p.provider;
    await saveBoth(reply, provider);
    await log(svc, elder, p.attempts, `plan_${span}`, p.provider);
    for (const n of new Set(p.notes)) await log(svc, elder, [], n, p.provider);
    return json(200, { reply, provider, ...(offer ? { confirm: true, action_id: offer } : {}) });
  }
  let r = await complete(cfg, messages, { apiKey: FIREWORKS_API_KEY, fallbackText: '' });
  if (r.provider === 'canned' || !r.text.trim()) {
    await log(svc, elder, r.attempts, 'model_unavailable', r.provider);
    return json(503, { error: 'model_unavailable' });
  }

  // 5. Checks. Language first: the reply must be in the language of this question.
  let status: string | undefined;
  const words = withoutAteSlot(withoutMoodSlot(r.text.replace(PAST_SLOTS, ' ')));   // a reply that is only <mood> has no language of its own
  if (words && langMismatch(words, lang)) {
    const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: langFix(lang) }], { apiKey: FIREWORKS_API_KEY, fallbackText: '' });
    const good = redo.provider !== 'canned' && redo.text.trim() !== '' && !langMismatch(redo.text, lang);
    status = good ? 'regen_lang' : 'lang_kept';
    r = good ? { ...redo, attempts: [...r.attempts, ...redo.attempts] } : { ...r, attempts: [...r.attempts, ...redo.attempts] };
  }
  if (medSlips(r.text, ctx.meds, ask, lang).length) {
    const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: medsFix(ctx.meds) }], { apiKey: FIREWORKS_API_KEY, fallbackText: '' });
    const good = redo.provider !== 'canned' && redo.text.trim() !== '' && medSlips(redo.text, ctx.meds, ask, lang).length === 0;
    status = good ? 'regen_meds' : 'meds_safe_line';
    r = good ? { ...redo, attempts: [...r.attempts, ...redo.attempts] } : { ...r, text: familyMedsSafeLine(lang, g), attempts: [...r.attempts, ...redo.attempts] };
  }
  if (contactOffer(r.text)) {
    const redo = await complete(cfg, [...messages, { role: 'assistant', content: r.text }, { role: 'system', content: FAMILY_CONTACT_FIX }], { apiKey: FIREWORKS_API_KEY, fallbackText: '' });
    const good = redo.provider !== 'canned' && redo.text.trim() !== '' && !contactOffer(redo.text) && medSlips(redo.text, ctx.meds, ask, lang).length === 0;
    status = good ? 'regen_contact' : 'contact_kept';
    if (good) r = { ...redo, attempts: [...r.attempts, ...redo.attempts] };
  }
  let reply = r.text;
  let blocked: string | undefined;
  const f = familyFilter(reply, ask, lang, g, profileWords(ctx.health?.profile));
  if (!f.ok) { blocked = f.reason; reply = f.text; }
  // The mood (2026-12-13): the model wrote <mood>, or forgot it for a question about the mood.
  // Read with the CAREGIVER's sign-in, only when the elder shares it; never with a photo.
  const slot = hasMoodSlot(reply);
  const wants = image ? null : asksFamilyMood(text);
  let provider: string = r.provider;
  // "How was his week?" / "yesterday?" (2026-12-14): the model wrote <week> / <yesterday>, the app
  // counts and writes the report (_shared/rafiq_family_past.ts). It has the mood in it.
  // "Did he eat?" (step37a): the app fills in <ate>; a day in the question ("امبارح") is handled there.
  const ate = !image && (hasAteSlot(reply) || asksAte(text));
  const span = image || ate ? null : pastSpan(reply, text);
  if (ate) reply = reply.replace(PAST_SLOTS, ' ');
  if (span) {
    // A blocked or wrong reply must not sit above the report: the report alone answers it.
    reply = putPast(blocked || status === 'meds_safe_line' ? '' : reply, span, pastReport(await familyPast(userClient, elder, span), span, lang, g));
    provider = span;
  } else if (slot || wants) {
    const mood = await familyMood(userClient, elder);
    // "How is he?" without the mood is still an answer; a question about the mood always gets a line.
    if (slot || wants === 'only' || mood.state === 'shared') { reply = putMood(reply, moodReply(mood, lang, g)); provider = 'mood'; }
  }
  if (ate) {
    // «هو قال لرفيق إنه كل؟»: only the fact, without the model's "his chat is private" above it.
    reply = putAte(blocked || asksElderChat(text) ? '' : reply, ateReply(await familyAte(userClient, elder), text, lang, g));
    provider = provider === 'mood' ? 'mood_ate' : 'ate';
  } else if (hasAteSlot(reply)) reply = withoutAteSlot(reply);
  reply = fill(reply);
  await saveBoth(reply, provider);
  await log(svc, elder, r.attempts, blocked ? `blocked_${blocked}` : status, r.provider);
  if (provider !== r.provider) await log(svc, elder, [], ate ? 'ate_filled' : span ? `past_${span}` : slot ? 'mood_filled' : 'mood_added', r.provider);
  return json(200, { reply, provider: r.provider, ...(blocked ? { blocked } : {}) });
});
