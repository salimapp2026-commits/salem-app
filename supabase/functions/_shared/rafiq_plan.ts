// A food plan for a day, a week or a whole month (founder 2026-12-08: "plan the whole week or
// the whole month depending on what he is asked … it doesn't have to be Egyptian food").
//
//   planSpan    what was asked: a day, a week or a month (null when the words don't say; the
//               handler then looks at the person's earlier messages, and a week is the default).
//   planParts   one system line per model call: a day or a week is one call; a month is FOUR
//               calls in parallel (one per week, each leaning to a different kitchen), so no
//               single reply is so long that it times out, and one bad week doesn't spoil the rest.
//   writePlan   runs the calls, checks each part with the handler's own checks (language,
//               gender, medicine names, contact offers, the safety filter), redoes a part ONCE
//               with the problem named while there is time, and puts the plan together. A week
//               of the month that still fails becomes "the same as week 1". Ends with the fixed
//               "check it with your doctor" line (never left to the model).
import { type Gender, type Lang, normalise } from './crisis.ts';
import type { Attempt, LlmResult } from './llm.ts';
import { asksDietPlan, planTurn } from './rafiq_health.ts';

export type Span = 'day' | 'week' | 'month';

const SPAN = {
  month: { en: /\b(month|monthly|30 days|four weeks|4 weeks)\b/i, ar: / (شهر|الشهر|لشهر|للشهر|شهري|شهريا|٣٠ يوم|30 يوم|اربع اسابيع|٤ اسابيع) / },
  week: { en: /\b(week|weekly|7 days|seven days)\b/i, ar: / (اسبوع|الاسبوع|لاسبوع|للاسبوع|اسبوعين|اسبوعي|الجمعه دي|٧ ايام|7 ايام|سبع ايام) / },
  day: { en: /\b(today|tomorrow|a day|one day|the day|daily)\b/i, ar: / (النهارده|انهارده|بكره|يوم واحد|ليوم|اليوم ده|لبكره) / },
};
/** The span the words name, or null when they don't say. A month wins over a week over a day. */
export function planSpan(text: string): Span | null {
  const n = normalise(text);
  for (const s of ['month', 'week', 'day'] as const) if (SPAN[s].en.test(text) || SPAN[s].ar.test(n)) return s;
  return null;
}

/** Max tokens per call: a day is short; a week (or one week of a month) has 7 day lines. */
export const PLAN_TOKENS: Record<Span, number> = { day: 1100, week: 1700, month: 1700 };

// Each week of a month leans to different kitchens (unless the person asked for something else).
const KITCHENS = [
  'home cooking from the Middle East and Egypt',
  'Mediterranean dishes (Greek, Turkish, Italian-style light dishes)',
  'Levantine, Gulf and North African dishes',
  'Asian and Western dishes (lentil dal, stir-fried vegetables with rice, soups, oven fish, salads)',
];
const AR_NUM = ['١', '٢', '٣', '٤'];

function shape(lang: Lang): string {
  return lang === 'en'
    ? 'Day lines look like: "Monday: breakfast … · lunch … · dinner …". Use day names starting Monday.'
    : 'Day lines look like: "السبت: فطار … · غدا … · عشا …". Use day names starting Saturday (السبت).';
}
const ANY_FOOD = 'Food from ANY cuisine, not only Egyptian: easy to cook at home or buy. If the person named a cuisine (Italian, Indian, Lebanese…), MOST lunches and dinners come from that cuisine, made light and healthy; foods they like or dislike, or a budget: follow that too.';
const SHORT = 'Each day line under 90 characters.';
const NO_ENDING = 'Do NOT end with "check with your doctor": the app adds that line itself.';

/** The system line for each call. */
export function planParts(span: Span, lang: Lang): string[] {
  const base = planTurn(lang);
  if (span === 'day') {
    return [`${base}\nTHE SPAN: ONE day. Breakfast, lunch, dinner and 1–2 snacks, one short line each, then ONE short line of tips (water, salt, sugar, walking). Up to 10 short lines. ${ANY_FOOD} ${NO_ENDING}`];
  }
  if (span === 'week') {
    return [`${base}\nTHE SPAN: a WHOLE WEEK. One short warm first line, then 7 day lines (a different lunch and dinner every day; mix kitchens across the week), then ONE line of snacks to pick from and ONE short line of tips. ${shape(lang)} ${SHORT} About 10 lines; the 2–4 sentences rule does not apply. ${ANY_FOOD} ${NO_ENDING}`];
  }
  return KITCHENS.map((k, i) => {
    const head = lang === 'en' ? `Week ${i + 1}` : `الأسبوع ${AR_NUM[i]}`;
    const last = i === 3 ? ' After the 7 day lines add ONE line of snacks to pick from and ONE short line of tips.' : ' Nothing after the 7 day lines.';
    return `${base}\nTHE SPAN: a WHOLE MONTH, written as 4 weeks by 4 writers. You write ONLY week ${i + 1} of 4. First line exactly "${head}", then 7 day lines.${last} No greeting, no intro. ${shape(lang)} ${SHORT} This week leans to ${k}, unless the person asked for a cuisine or named foods: then follow the person. Every day different; rotate fish, chicken, beans and lentils, eggs, a little red meat. ${ANY_FOOD} ${NO_ENDING}`;
  });
}

function intro(span: Span, lang: Lang): string {
  if (span !== 'month') return '';
  return lang === 'en' ? "Here's a food plan for a whole month: 4 different weeks 😊" : 'ده نظام أكل لشهر كامل: ٤ أسابيع مختلفة 😊';
}
function sameAs(lang: Lang, k: number, j: number): string {
  return lang === 'en' ? `Week ${k + 1}: the same as week ${j + 1}.` : `الأسبوع ${AR_NUM[k]}: نفس أكل الأسبوع ${AR_NUM[j]}.`;
}
/** The fixed last line. Family: the doctor of the older person. */
export function planEnding(lang: Lang, who: 'elder' | 'family', g: Gender): string {
  if (lang === 'en') return who === 'family' ? 'Please check it with the doctor.' : 'Please check it with your doctor.';
  return who === 'family' ? 'راجعوا الكلام ده مع الدكتور.' : g === 'f' ? 'راجعي الكلام ده مع الدكتور.' : 'راجع الكلام ده مع الدكتور.';
}
/** Every call failed: an honest line, never half a plan. */
export function planFailed(lang: Lang, g: Gender): string {
  if (lang === 'en') return "Sorry, I couldn't write the plan right now. Please try again in a little while 🙏";
  return g === 'f' ? 'معلش، مقدرتش أكتب النظام دلوقتي. جربي تاني كمان شوية 🙏' : 'معلش، مقدرتش أكتب النظام دلوقتي. جرب تاني كمان شوية 🙏';
}
/** A correction for a part the filter blocked for something other than a dose word. */
export const PLAN_FIX = 'Your last draft used words the app blocks in a food plan: a disease or condition not in CONTEXT\'s health history, a medicine, a dose, or a promise that a food treats something. Rewrite the same plan without them. Same language, same gender, same layout.';

/** One call: the system line, and on a redo the draft + the problem. budgetMs = the time left
 *  for this call (the handler spreads it over the providers). */
export type PlanGen = (system: string, redo?: { draft: string; note: string }, budgetMs?: number) => Promise<LlmResult>;

export const PLAN_LIMITS = { totalMs: 140_000, redoBeforeMs: 75_000 };

export async function writePlan(o: {
  span: Span; lang: Lang; who: 'elder' | 'family'; g: Gender;
  gen: PlanGen;
  /** Safety (filter, medicine names, contact offers): null = clean, else the correction. A
   *  part that still fails after its redo is never shown. */
  check: (text: string) => string | null;
  /** Wording (gender, language): one redo when there is time, but the draft is kept if the
   *  redo is no better. Never fails a plan on its own. */
  soft?: (text: string) => string | null;
  started: number;
  now?: () => number;
}): Promise<{ text: string | null; provider: string; attempts: Attempt[]; notes: string[] }> {
  const now = o.now ?? (() => Date.now());
  const parts = planParts(o.span, o.lang);
  const attempts: Attempt[] = [];
  const notes: string[] = [];
  let provider = 'canned';

  const take = (t: string, p: string) => { if (provider === 'canned') provider = p; return t; };
  const one = async (sys: string): Promise<string | null> => {
    const r = await o.gen(sys);
    attempts.push(...r.attempts);
    const t = r.provider !== 'canned' ? r.text.trim() : '';
    if (!t) return null;
    const hard = o.check(t);
    const soft = hard ? null : o.soft?.(t) ?? null;
    if (!hard && !soft) return take(t, r.provider);
    const spent = now() - o.started;
    if (spent > PLAN_LIMITS.redoBeforeMs) {
      notes.push(hard ? 'plan_no_time' : 'plan_soft_kept');
      return hard ? null : take(t, r.provider);
    }
    const redo = await o.gen(sys, { draft: t, note: (hard ?? soft)! }, PLAN_LIMITS.totalMs - spent);
    attempts.push(...redo.attempts);
    const t2 = redo.provider !== 'canned' ? redo.text.trim() : '';
    const safe2 = !!t2 && !o.check(t2);
    if (safe2 && !o.soft?.(t2)) { notes.push('plan_regen'); return take(t2, redo.provider); }
    if (!hard) { notes.push('plan_soft_kept'); return take(t, r.provider); }   // wording only: keep the first draft
    if (safe2) { notes.push('plan_regen'); return take(t2, redo.provider); }  // safe now, a wording slip left
    notes.push('plan_part_blocked');
    return null;
  };

  const got = await Promise.all(parts.map(one));
  const first = got.findIndex((t) => t);
  if (first < 0) return { text: null, provider, attempts, notes };
  const body = got.map((t, k) => t ?? sameAs(o.lang, k, first));
  if (got.some((t) => !t)) notes.push('plan_week_fallback');
  const end = planEnding(o.lang, o.who, o.g);
  let text = [intro(o.span, o.lang), ...body].filter(Boolean).join('\n\n');
  if (text.length + end.length + 2 > MAX_REPLY) text = text.slice(0, MAX_REPLY - end.length - 4).replace(/\n[^\n]*$/, '');   // whole lines only
  text = `${text}\n\n${end}`;
  return { text, provider, attempts, notes };
}

/** The span for this turn: the words of this message, else (only for an answer to "what is
 *  your weight?", which carries no span) the person's own plan request before it, else a week.
 *  earlier = the person's earlier messages, newest first; only plan requests count. */
export function spanFor(text: string, earlier: string[] = []): Span {
  const s = planSpan(text);
  if (s) return s;
  for (const e of earlier) if (asksDietPlan(e)) return planSpan(e) ?? 'week';
  return 'week';
}

/** Max characters a long reply keeps when it is sent back to the model in later turns (a month
 *  plan would otherwise ride along in every prompt). */
export const HISTORY_CLIP = 1500;
export function clipForModel(text: string): string {
  return text.length > HISTORY_CLIP ? `${text.slice(0, HISTORY_CLIP)} …` : text;
}
/** The safety cap of the chat tables (step35b: 12000). */
export const MAX_REPLY = 11_900;
