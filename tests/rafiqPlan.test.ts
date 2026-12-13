// A food plan for a day, a week or a whole month (founder 2026-12-08), any cuisine.
import { describe, expect, it } from 'vitest';
import { asksDietPlan } from '../supabase/functions/_shared/rafiq_health';
import { HISTORY_CLIP, MAX_REPLY, PLAN_LIMITS, clipForModel, planEnding, planFailed, planParts, planSpan, spanFor, writePlan } from '../supabase/functions/_shared/rafiq_plan';
import { filterReply } from '../supabase/functions/_shared/rafiqSafety';
import { waitFor } from '../native/src/lib/rafiqChat/wait';

const ok = (text: string) => ({ text, provider: 'deepseek', model: 'm', attempts: [{ provider: 'deepseek', model: 'm', latency_ms: 5, status: 'ok', tokens_in: 1, tokens_out: 1 }] });
const canned = { text: '', provider: 'canned', model: null, attempts: [] };

describe('plan span', () => {
  it('reads a day, a week or a month from the words', () => {
    expect(planSpan('اعملي نظام أكل للشهر')).toBe('month');
    expect(planSpan('عايز جدول أكل لمدة شهر كامل')).toBe('month');
    expect(planSpan('Make me a meal plan for the whole month')).toBe('month');
    expect(planSpan('اكتبلي جدول اكل للاسبوع')).toBe('week');
    expect(planSpan('a weekly meal plan please')).toBe('week');
    expect(planSpan('نظام أكل لبكره')).toBe('day');
    expect(planSpan('a diet plan for today')).toBe('day');
    expect(planSpan('اعملي نظام أكل')).toBeNull();
  });
  it('an answer with only numbers keeps the span of the plan request; a week by default', () => {
    expect(spanFor('٨٠ كيلو و ١٧٠', ['اعملي نظام أكل للشهر'])).toBe('month');
    expect(spanFor('80 kg 170 cm', ['hello', 'diet plan for a week'])).toBe('week');
    expect(spanFor('اعملي نظام أكل', [])).toBe('week');
    // unrelated earlier words never set the span
    expect(spanFor('80 kg 170 cm', ['هسافر الشهر الجاي', 'اعملي نظام أكل'])).toBe('week');
    expect(spanFor('٨٠ كيلو', ['النهارده الجو حلو'])).toBe('week');
  });
  it('long replies are clipped when sent back to the model', () => {
    expect(clipForModel('x'.repeat(5000))).toHaveLength(HISTORY_CLIP + 2);
    expect(clipForModel('short')).toBe('short');
  });
  it('spots week and month plan requests', () => {
    for (const t of ['اعملي أكل الأسبوع', 'عايز وجبات الشهر', 'plan my meals for the month', 'what should I eat this week', 'food for the whole month'])
      expect(asksDietPlan(t), t).toBe(true);
    for (const t of ['هسافر الشهر الجاي', 'what did I eat last week', 'plan a walk this week']) expect(asksDietPlan(t), t).toBe(false);
  });
});

describe('plan parts', () => {
  it('a day and a week are one call; a month is four weeks, each leaning to a different kitchen', () => {
    expect(planParts('day', 'ar')).toHaveLength(1);
    expect(planParts('week', 'en')[0]).toMatch(/WHOLE WEEK/);
    const m = planParts('month', 'ar');
    expect(m).toHaveLength(4);
    expect(m[0]).toContain('الأسبوع ١');
    expect(m[3]).toContain('الأسبوع ٤');
    expect(new Set(m.map((x) => x.match(/leans to ([^,]+)/)?.[1])).size).toBe(4);
  });
  it('never only Egyptian food, never the doctor line from the model, the filter words named', () => {
    for (const p of [...planParts('day', 'ar'), ...planParts('week', 'en'), ...planParts('month', 'en')]) {
      expect(p).toMatch(/not only Egyptian/);
      expect(p).toMatch(/MOST lunches and dinners come from that cuisine/);
      expect(p).toMatch(/app adds that line/);
      expect(p).toContain('قرصين');
    }
  });
  it('the fixed lines pass the filter', () => {
    for (const t of [planEnding('ar', 'elder', 'f'), planEnding('en', 'family', null), planFailed('ar', 'm'), planFailed('en', null)])
      expect(filterReply(t, 'اعملي نظام أكل', t.match(/[a-z]/i) ? 'en' : 'ar', 'm').ok, t).toBe(true);
    expect(planEnding('ar', 'elder', 'f')).toBe('راجعي الكلام ده مع الدكتور.');
    expect(planEnding('ar', 'family', 'm')).toBe('راجعوا الكلام ده مع الدكتور.');
  });
});

describe('writePlan', () => {
  const base = { lang: 'ar' as const, who: 'elder' as const, g: 'm' as const, started: 0, now: () => 1000 };
  it('a month: four weeks in parallel, an intro and the doctor line', async () => {
    const seen: string[] = [];
    const r = await writePlan({ ...base, span: 'month', check: () => null,
      gen: async (sys) => { seen.push(sys); const k = sys.match(/week (\d) of 4/)![1]; return ok(`الأسبوع ${k}\nالسبت: فطار فول · غدا سمك · عشا زبادي`); } });
    expect(seen).toHaveLength(4);
    expect(r.text).toMatch(/^ده نظام أكل لشهر كامل/);
    for (const k of ['1', '2', '3', '4']) expect(r.text).toContain(`الأسبوع ${k}`);
    expect(r.text!.endsWith('راجع الكلام ده مع الدكتور.')).toBe(true);
    expect(r.attempts).toHaveLength(4);
  });
  it('a blocked part is redone once with the problem named', async () => {
    let calls = 0;
    const r = await writePlan({ ...base, span: 'week', check: (t) => (t.includes('قرصين') ? 'FIX' : null),
      gen: async (_s, redo) => { calls++; return ok(redo ? `فطار اتنين طعمية (${redo.note})` : 'فطار قرصين طعمية'); } });
    expect(calls).toBe(2);
    expect(r.text).toContain('(FIX)');
    expect(r.notes).toContain('plan_regen');
  });
  it('a week of the month that still fails becomes "the same as week N"; nothing at all → null', async () => {
    const r = await writePlan({ ...base, span: 'month', check: (t) => (t.includes('BAD') ? 'FIX' : null),
      gen: async (sys) => (sys.includes('week 2 of 4') ? ok('BAD') : ok('week ok')) });
    expect(r.text).toContain('الأسبوع ٢: نفس أكل الأسبوع ١.');
    expect(r.notes).toContain('plan_week_fallback');
    const none = await writePlan({ ...base, span: 'week', check: () => null, gen: async () => canned });
    expect(none.text).toBeNull();
  });
  it('a wording slip (gender, language) never fails a plan: the draft is kept when the redo is no better', async () => {
    const r = await writePlan({ ...base, span: 'week', check: () => null, soft: () => 'GENDER', gen: async () => ok('السبت: فطار فول') });
    expect(r.text).toContain('السبت: فطار فول');
    expect(r.notes).toContain('plan_soft_kept');
  });
  it('a safety block fixed by the redo is used even if a wording slip remains', async () => {
    const r = await writePlan({ ...base, span: 'day', check: (t) => (t.includes('BAD') ? 'FIX' : null), soft: () => 'GENDER',
      gen: async (_s, redo) => ok(redo ? 'clean' : 'BAD') });
    expect(r.text).toContain('clean');
  });
  it('a reply over the table cap is cut at a whole line and keeps the doctor line', async () => {
    const line = 'السبت: فطار فول · غدا سمك · عشا زبادي\n';
    const r = await writePlan({ ...base, span: 'month', check: () => null, gen: async () => ok(line.repeat(120)) });
    expect(r.text!.length).toBeLessThanOrEqual(MAX_REPLY);
    expect(r.text!.endsWith('راجع الكلام ده مع الدكتور.')).toBe(true);
  });
  it('no redo once the time is mostly spent', async () => {
    let calls = 0;
    const r = await writePlan({ ...base, span: 'day', now: () => PLAN_LIMITS.redoBeforeMs + 1, check: () => 'FIX',
      gen: async () => { calls++; return ok('x'); } });
    expect(calls).toBe(1);
    expect(r.text).toBeNull();
    expect(r.notes).toContain('plan_no_time');
  });
});

describe('the app waits longer for a plan', () => {
  it('plan words or numbers get the long wait', () => {
    expect(waitFor('اعملي نظام أكل للشهر')).toBe(150_000);
    expect(waitFor('٨٠ كيلو')).toBe(150_000);
    expect(waitFor('a meal plan for the week')).toBe(150_000);
    expect(waitFor('صباح الخير')).toBe(30_000);
  });
});
