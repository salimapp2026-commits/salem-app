// rafiq-checkin (verify_jwt: false; service role only). Rafiq chat Phase C (step34c).
//
// Called by cron salem_rafiq_checkin every 30 minutes with { mode: 'tick' }. For each
// elder with Rafiq chat on (test accounts only: rafiq_proactive_candidates), at most ONE
// proactive message (_shared/rafiq_checkin.ts decides: plan follow-up → ML check-in →
// plain check-in; 3 a day, 2 h apart, quiet hours, never during an open SOS / fall):
//   1. claim it in rafiq_proactive (unique → never twice), 2. the message in
//   rafiq_messages (kind followup / checkin), 3. a GENERIC push to the elder
//   ("رفيق بيسأل عليك"), because the family can read the push log.
// At concern_hour (Cairo), once a day: the gentle mood concern for elders who share
// their mood (rafiq_concerns + one push to the family, never doctors, at most every 14 days).
//
// app_config rafiq_llm.proactive.enabled = false → nothing runs, except a forced run for
// ONE elder ({ mode: 'tick', elder_id }), which still needs that elder to be allowed and
// to have Rafiq chat on (the live check uses it on the test elder).
// Logs nothing personal: counts only in the response.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { Gender, Lang } from '../_shared/crisis.ts';
import { isInternalCall } from '../_shared/internalAuth.ts';
import {
  type ElderState, type ProactiveCfg, PUSH, cairo, checkinGender, checkinLang, concernTexts, decide, lowMoodDays, mergeProactive, mlSupports,
  proactiveText, shouldConcern,
} from '../_shared/rafiq_checkin.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Candidate = { elder_id: string; display_name: string | null; gender: string | null; preferred_locale: string | null; mood_sharing: boolean };

async function push(body: Record<string, unknown>) {
  await fetch(`${SUPABASE_URL}/functions/v1/notify-fanout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE}`, apikey: SERVICE_ROLE!, 'Content-Type': 'application/json', 'x-salem-system-call': '1' },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}

async function stateOf(svc: SupabaseClient, elder: string, today: string, now: Date): Promise<ElderState> {
  const dayAgo = new Date(now.getTime() - 48 * 3600_000).toISOString();
  const [sent, last, lastElder, alert, plans, score, ml] = await Promise.all([
    svc.from('rafiq_proactive').select('kind, ref, sent_at').eq('elder_id', elder).eq('cairo_day', today).neq('kind', 'concern'),
    svc.from('rafiq_proactive').select('sent_at').eq('elder_id', elder).neq('kind', 'concern').order('sent_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('rafiq_messages').select('created_at').eq('elder_id', elder).eq('role', 'elder').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('health_alerts').select('id').eq('elder_id', elder).in('kind', ['sos', 'fall_detected']).is('resolved_at', null)
      .gte('created_at', new Date(now.getTime() - 24 * 3600_000).toISOString()).limit(1),
    svc.from('rafiq_plans').select('id, activity, description, due_at, status').eq('elder_id', elder).eq('status', 'pending').gte('due_at', dayAgo).order('due_at'),
    svc.from('rafiq_scores').select('scored_for, level, learning, created_at').eq('elder_id', elder).order('scored_for', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('rafiq_proactive').select('ref').eq('elder_id', elder).eq('kind', 'ml_checkin').order('sent_at', { ascending: false }).limit(10),
  ]);
  return {
    sentToday: (sent.data ?? []) as ElderState['sentToday'],
    lastProactiveAt: last.data?.sent_at ?? null,
    lastElderMessageAt: lastElder.data?.created_at ?? null,
    openAlert: (alert.data ?? []).length > 0,
    plans: (plans.data ?? []) as ElderState['plans'],
    score: score.data ? { scored_for: String(score.data.scored_for), level: String(score.data.level), learning: !!score.data.learning, created_at: String(score.data.created_at) } : null,
    mlSentFor: ((ml.data ?? []) as { ref: string }[]).map((x) => x.ref),
  };
}

async function proactive(svc: SupabaseClient, c: Candidate, cfg: ProactiveCfg, now: Date): Promise<string> {
  const today = cairo(now).day;
  const d = decide(await stateOf(svc, c.elder_id, today, now), now, cfg);
  if (d.kind === 'none') return d.why;
  const lang: Lang = checkinLang(c.preferred_locale);
  const gender: Gender = checkinGender(c.gender);
  // 1. claim (unique) — a second tick, or a retry, can never send it twice
  const claim = await svc.from('rafiq_proactive').insert({ elder_id: c.elder_id, kind: d.kind, ref: d.ref, cairo_day: today }).select('id').maybeSingle();
  if (claim.error || !claim.data) return 'already_sent';
  // 2. the message
  const text = proactiveText(d, lang, gender, `${c.elder_id}:${today}:${d.kind}`);
  const msg = await svc.from('rafiq_messages')
    .insert({ elder_id: c.elder_id, role: 'rafiq', text, kind: d.kind === 'followup' ? 'followup' : 'checkin', provider: 'proactive' })
    .select('id').single();
  await svc.from('rafiq_proactive').update({ message_id: msg.data?.id ?? null }).eq('id', claim.data.id);
  if (d.kind === 'followup') {
    await svc.from('rafiq_plans').update({ status: 'asked', asked_at: now.toISOString(), updated_at: now.toISOString() }).eq('id', d.plan.id);
  }
  // 3. the push (generic text; the message is in the chat)
  await push({
    elder_id: c.elder_id, severity: 'info', source_kind: 'rafiq', recipients: 'elder',
    title_ar: PUSH.ar.title, body_ar: PUSH.ar.body, texts: PUSH, extra_data: { screen: 'rafiq-chat', kind: 'checkin' },
  });
  return d.kind;
}

async function concern(svc: SupabaseClient, c: Candidate, cfg: ProactiveCfg, now: Date): Promise<string> {
  if (!c.mood_sharing) return 'no_sharing';
  const today = cairo(now).day;
  const from = cairo(new Date(now.getTime() - (cfg.concern_window_days - 1) * 86400_000)).day;
  const [mood, scores, last] = await Promise.all([
    svc.from('rafiq_mood_signals').select('day, score').eq('elder_id', c.elder_id).gte('day', from),
    svc.from('rafiq_scores').select('reasons').eq('elder_id', c.elder_id).gte('scored_for', from),
    svc.from('rafiq_concerns').select('notified_at').eq('elder_id', c.elder_id).eq('type', 'low_mood_sustained')
      .order('notified_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
  ]);
  const low = lowMoodDays((mood.data ?? []) as { day: string; score: number }[], from, cfg);
  const ml = mlSupports(((scores.data ?? []) as { reasons: unknown }[]).flatMap((s) => (Array.isArray(s.reasons) ? s.reasons : [])));
  if (!shouldConcern(low.length, ml, last.data?.notified_at ?? null, now, cfg)) return 'no_concern';
  const claim = await svc.from('rafiq_proactive').insert({ elder_id: c.elder_id, kind: 'concern', ref: today, cairo_day: today }).select('id').maybeSingle();
  if (claim.error || !claim.data) return 'already_sent';
  await svc.from('rafiq_concerns').insert({ elder_id: c.elder_id, type: 'low_mood_sustained', started_on: low[0], notified_at: now.toISOString(), status: 'open' });
  const gender: Gender = checkinGender(c.gender);
  const t = concernTexts(String(c.display_name ?? '').split(/\s+/)[0] ?? '', gender);
  await push({
    elder_id: c.elder_id, severity: 'info', source_kind: 'rafiq', exclude_roles: ['doctor'],
    title_ar: t.ar.title, body_ar: t.ar.body, texts: t,
  });
  return 'concern';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  // verify_jwt is off: THIS is the gate. Only the service-role key (cron via Vault).
  if (!isInternalCall(req.headers, SERVICE_ROLE)) return json(401, { error: 'unauthorized' });
  const body = await req.json().catch(() => ({})) as { mode?: string; elder_id?: string };
  if (body.mode !== 'tick') return json(400, { error: 'mode' });
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE!);
  const { data: cfgRow } = await svc.from('app_config').select('value').eq('key', 'rafiq_llm').maybeSingle();
  const cfg = mergeProactive((cfgRow?.value as { proactive?: unknown } | null)?.proactive);
  const forced = typeof body.elder_id === 'string' && body.elder_id.length > 0;
  if (!cfg.enabled && !forced) return json(200, { skipped: 'disabled' });

  const now = new Date();
  const { data: cands, error } = await svc.rpc('rafiq_proactive_candidates', { p_elder: forced ? body.elder_id : null });
  if (error) return json(500, { error: 'candidates' });
  const out: Record<string, number> = {};
  const count = (k: string) => { out[k] = (out[k] ?? 0) + 1; };
  const concernDue = cairo(now).hour === cfg.concern_hour;
  for (const c of (cands ?? []) as Candidate[]) {
    try {
      count(await proactive(svc, c, cfg, now));
      if (concernDue) count(`concern:${await concern(svc, c, cfg, now)}`);
    } catch {
      count('error');
    }
  }
  return json(200, { elders: (cands ?? []).length, ...out });
});
