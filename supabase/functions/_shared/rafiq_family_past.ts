// "How was his week?" / "did he take it yesterday?" in the caregiver chat (Adam, 2026-12-14).
// Like the mood (rafiq_family_mood.ts): the MODEL writes the reply and puts <week> or <yesterday>
// where the report goes; the app counts and writes the report. So no number is the model's, and
// nothing more than the privacy policy lists ("today's doses") goes to Fireworks.
// Read with the CAREGIVER's own sign-in (RLS: circle + health permission); the mood only when
// the elder shares it. Never the elder's chat. Never logged; in the model's history such a reply
// is only the placeholder (familyHistory, providers 'week' / 'yesterday').
import { type Gender, type Lang, normalise } from './crisis.ts';
import { familyMood } from './rafiq_family_mood.ts';
import { medName } from './rafiq_prompt.ts';

export type Span = 'week' | 'yesterday';
export const PAST_SLOT: Record<Span, string> = { week: '<week>', yesterday: '<yesterday>' };
const slotRe = (s: Span, flags: string) => new RegExp(`<\\s*${s}\\s*>(?:[ \\t]*[.،,!])?`, flags);
export const PAST_SLOTS = /<\s*(week|yesterday)\s*>/gi;

/** Which report the reply needs: what the model wrote, or the question itself if it forgot. */
export function pastSpan(reply: string, question: string): Span | null {
  for (const s of ['week', 'yesterday'] as const) if (slotRe(s, 'i').test(reply)) return s;
  return asksPast(question);
}
const ASK = {
  week: {
    ar: / (ال|لل|بال|طول ال|ل)?(اسبوع|اسبوعين) | (الايام|ايام) (اللي|الي) (فاتت|فات) | (اخر|ال)? ?(سبع|7|٧|كام) (ايام|يوم) | الشهر (ده|دا|اللي|الي) /,
    en: /\b(this|last|past|whole|all|entire) week\b|\b(last|past) (few|couple of|7|seven) days\b|\bthis month\b|\bweekly\b/i,
  },
  yesterday: { ar: / (امبارح|مبارح|انبارح) /, en: /\byesterday\b/i },
};
const FUTURE = { ar: / (الجاي|الجايه|اللي جاي|بكره|القادم) /, en: /\bnext (week|month|few)\b|\bcoming\b/i };
/** It is about how the elder was (a question), not "I visited him yesterday". */
const ABOUT = {
  ar: / [وف]?(ال|ب|بال)?(خد|خدت|خده|خدها|اخد|اخدت|دوا|دواه|دواها|ادويه|ادويته|ادويتها|جرعات|جرعاته|جرعه|علاج|علاجه|عامل|عامله|كان|كانت|اخبار|اخباره|اخبارها|حالته|حالتها|طمني|طمنيني|مزاج|مزاجه|مزاجها|مبسوط|مبسوطه|زعلان|زعلانه|نفسيته|نفسيتها|نبض|نبضه|نبضها|ضغط|ضغطه|ضغطها|خطوات|قراءات|قراءاته|ملخص|تقرير|كويس|كويسه|تمام|ازاي) /,
  en: /\b(how|did|was|were|is|has|report|summary|medicines?|pills?|doses?|mood|pressure|heart|steps|readings?)\b/i,
};
export function asksPast(text: string): Span | null {
  const n = normalise(text);
  if (FUTURE.ar.test(n) || FUTURE.en.test(text)) return null;
  const about = ABOUT.ar.test(n) || ABOUT.en.test(text) || n.trim().split(' ').length <= 4;
  if (!about) return null;
  if (ASK.week.ar.test(n) || ASK.week.en.test(text)) return 'week';
  return ASK.yesterday.ar.test(n) || ASK.yesterday.en.test(text) ? 'yesterday' : null;
}

/** The report goes on its own lines where the model put the slot (once), or at the end. */
export function putPast(reply: string, span: Span, report: string): string {
  const clean = reply.replace(/<\s*mood\s*>(?:[ \t]*[.،,!])?/gi, '');   // the report has the mood in it
  let done = false;
  const other: Span = span === 'week' ? 'yesterday' : 'week';
  const out = clean.replace(slotRe(other, 'gi'), '').replace(slotRe(span, 'gi'), () => { if (done) return ''; done = true; return `\n${report}\n`; });
  return (done ? out : `${out.trim()}\n\n${report}`).replace(/[ \t]{2,}/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

type Day = { day: string; due: number; done: number; skipped: number };
export type Past = {
  span: Span; days: Day[];
  doses: { med: string; time: string; status: string }[];   // yesterday only: each dose
  hr: { min: number; max: number } | null;
  bp: { sys: number; dia: number; day: string; n: number } | null;
  steps: { perDay: number; days: number } | null;
  moods: { day: string; mood: 1 | 2 | 3 }[] | null;         // null = not shared (or not known)
  moodPrivate: boolean;
};

// deno-lint-ignore no-explicit-any
type UserDb = { rpc(fn: string, args: unknown): any; from(table: string): any };
const TZ = 'Africa/Cairo';
const cairo = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export async function familyPast(user: UserDb, elder: string, span: Span, now = new Date()): Promise<Past | null> {
  try {
    const today = cairo(now);
    const list = span === 'yesterday' ? [plus(today, -1)] : Array.from({ length: 7 }, (_, i) => plus(today, i - 6));
    const inList = new Set(list);
    // A day wider on each side (summer time), then kept by the Cairo day.
    const from = `${plus(list[0], -1)}T00:00:00Z`;
    const to = new Date(Math.min(now.getTime(), Date.parse(`${plus(list[list.length - 1], 2)}T00:00:00Z`))).toISOString();
    // The readings themselves, not vital_daily_summaries: that table had stopped filling
    // (last computed 2026-11-07, checked live 2026-12-14). The Cairo edges of the span:
    const edge = (day: string) => { for (const h of [22, 21]) { const d = new Date(`${plus(day, -1)}T${h}:00:00Z`); if (hm(d) === '00:00') return d.toISOString(); } return `${plus(day, -1)}T22:00:00Z`; };
    const vFrom = edge(list[0]);
    const vTo = new Date(Math.min(now.getTime(), Date.parse(edge(plus(list[list.length - 1], 1))) - 1)).toISOString();
    const v = (kind: string, cols: string) => user.from('vitals').select(cols).eq('elder_id', elder).eq('kind', kind).gte('captured_at', vFrom).lte('captured_at', vTo);
    const hrEdge = (ascending: boolean) => v('heart_rate', 'value_numeric').gt('value_numeric', 0).order('value_numeric', { ascending }).limit(1);
    const stepRows = async () => {   // a reading a minute: 1000 rows a page
      const all: { value_numeric: number | null; captured_at: string }[] = [];
      for (let p = 0; p < 12; p++) {
        const r = await v('steps', 'value_numeric, captured_at').order('captured_at').range(p * 1000, p * 1000 + 999);
        if (r.error) return [];
        all.push(...(r.data ?? []));
        if ((r.data ?? []).length < 1000) break;
      }
      return all;
    };
    const [ev, lo, hi, bpRows, stepList, mood] = await Promise.all([
      user.from('reminder_events').select('scheduled_at, status, reminders!inner(title, kind, medications(name))').eq('elder_id', elder)
        .eq('reminders.kind', 'medication').gte('scheduled_at', from).lte('scheduled_at', to).order('scheduled_at').limit(1000),
      hrEdge(true), hrEdge(false),
      v('blood_pressure', 'value_systolic, value_diastolic, captured_at').order('captured_at', { ascending: false }).limit(200),
      stepRows(),
      familyMood(user, elder, now),
    ]);
    // Only when the elder shares it: the table's own rule checks just the health permission.
    const shared = mood.state === 'shared';
    const moodRows = shared
      ? await user.from('elder_moods').select('day, mood').eq('elder_id', elder).gte('day', list[0]).lte('day', list[list.length - 1]).order('day') : null;
    if (ev.error) return null;
    type Ev = { scheduled_at: string; status: string; reminders: { title?: string | null; medications?: { name?: string } | null } | null };
    const events = ((ev.data ?? []) as Ev[]).map((e) => ({ at: new Date(e.scheduled_at), status: e.status, med: medName(e.reminders?.medications?.name || e.reminders?.title || '') }))
      .filter((e) => inList.has(cairo(e.at)) && e.at.getTime() <= now.getTime());
    const days = list.map((day) => {
      const d = events.filter((e) => cairo(e.at) === day);
      return { day, due: d.length, done: d.filter((e) => e.status === 'done').length, skipped: d.filter((e) => e.status === 'skipped').length };
    });
    const one = (r: { data?: { value_numeric: number | null }[] | null }) => Math.round(Number(r.data?.[0]?.value_numeric ?? 0));
    const bps = ((bpRows.data ?? []) as { value_systolic: number | null; value_diastolic: number | null; captured_at: string }[])
      .filter((b) => b.value_systolic && inList.has(cairo(new Date(b.captured_at))));
    const byDay = new Map<string, number>();
    for (const s of stepList) byDay.set(cairo(new Date(s.captured_at)), (byDay.get(cairo(new Date(s.captured_at))) ?? 0) + Number(s.value_numeric ?? 0));
    const st = [...byDay.values()].filter((x) => x > 0);
    return {
      span, days,
      doses: span === 'yesterday' ? events.map((e) => ({ med: e.med, time: hm(e.at), status: e.status })) : [],
      hr: one(lo) && one(hi) ? { min: one(lo), max: one(hi) } : null,
      bp: bps.length ? { sys: Number(bps[0].value_systolic), dia: Number(bps[0].value_diastolic), day: cairo(new Date(bps[0].captured_at)), n: bps.length } : null,
      steps: st.length ? { perDay: Math.round(st.reduce((a, b) => a + b, 0) / st.length), days: st.length } : null,
      moods: moodRows && !moodRows.error ? ((moodRows.data ?? []) as { day: string; mood: 1 | 2 | 3 }[]).filter((m) => inList.has(m.day) && [1, 2, 3].includes(m.mood)) : null,
      moodPrivate: mood.state === 'private',
    };
  } catch { return null; }
}

const LABEL = { ar: { 3: 'بخير', 2: 'تعبان', 1: 'زعلان' }, en: { 3: 'Good', 2: 'Tired', 1: 'Sad' } } as const;
const label = (day: string, lang: Lang, long = false) => new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn',
  { weekday: 'long', ...(long ? { day: 'numeric', month: 'long' } : {}), timeZone: 'UTC' });

/** The report: counts and readings as recorded, no judgement. "Not recorded as taken", never
 *  "didn't take": the app only knows what was tapped. <name> is filled in after. */
export function pastReport(p: Past | null, span: Span, lang: Lang, g: Gender): string {
  const en = lang === 'en';
  const f = g === 'f';
  if (!p) return en ? 'I couldn\'t get those days right now. Please try again in a little while.' : 'معرفتش أجيب الأيام دي دلوقتي. جرّب تاني كمان شوية.';
  const out: string[] = [];
  const due = p.days.reduce((s, d) => s + d.due, 0);
  const done = p.days.reduce((s, d) => s + d.done, 0);
  const skipped = p.days.reduce((s, d) => s + d.skipped, 0);
  const first = p.days[0].day;
  const last = p.days[p.days.length - 1].day;
  const took = f ? 'خدت' : 'خد';
  out.push(span === 'week' ? (en ? `<name>'s last 7 days (${label(first, lang, true)} to ${label(last, lang, true)}):` : `آخر 7 أيام (من ${label(first, lang, true)} إلى ${label(last, lang, true)}):`)
    : (en ? `Yesterday, ${label(first, lang, true)}:` : `امبارح، ${label(first, lang, true)}:`));
  if (!due) out.push(en ? '• Medicines: no doses were scheduled.' : '• الأدوية: مفيش جرعات كان ميعادها جه.');
  else if (span === 'yesterday') {
    const st = (s: string) => s === 'done' ? (en ? 'taken' : f ? 'خدتها' : 'خدها') : s === 'skipped' ? (en ? 'skipped' : f ? 'اختارت تتخطاها' : 'اختار يتخطاها') : (en ? 'not recorded as taken' : `مش متسجل إن${f ? 'ها' : 'ه'} ${f ? 'خدتها' : 'خدها'}`);
    out.push(`${en ? '• Medicines' : '• الأدوية'}: ${p.doses.map((d) => `${d.med} ${d.time} ${st(d.status)}`).join(en ? '; ' : '، ')}.`);
  } else {
    out.push(en ? `• Medicines: ${done} of ${due} doses recorded as taken${skipped ? `, ${skipped} skipped` : ''}.` : `• الأدوية: ${done ? `متسجل إن${f ? 'ها' : 'ه'} ${took} ${done} من ${due} جرعة` : `${due} جرعة، ومفيش ولا واحدة متسجل إن${f ? 'ها' : 'ه'} ${took}ها`}${skipped ? `، واتخط${f ? 'ت' : 'ى'} ${skipped}` : ''}.`);
    const by = p.days.filter((d) => d.due);
    if (done > 0 && done < due) out.push(`  ${by.map((d) => en ? `${label(d.day, lang)} ${d.done} of ${d.due}` : `${label(d.day, lang)} ${d.done} من ${d.due}`).join(en ? ', ' : '، ')}.`);
  }
  if (due && done === 0 && !skipped) out.push(en ? `  ${f ? 'She' : 'He'} may have taken them without recording it, so it is best to ask.` : f ? '  ممكن تكون خدتهم ومسجلتش، فالأحسن تسألها.' : '  ممكن يكون خدهم ومسجلش، فالأحسن تسأله.');
  const read: string[] = [];
  if (p.hr) read.push(en ? `heart rate between ${p.hr.min} and ${p.hr.max}` : `النبض بين ${p.hr.min} و${p.hr.max}`);
  if (p.bp) read.push(en ? `last blood pressure ${p.bp.sys}/${p.bp.dia} (${label(p.bp.day, lang)})` : `آخر ضغط ${p.bp.sys}/${p.bp.dia} (${label(p.bp.day, lang)})`);
  if (p.steps) read.push(en ? `about ${p.steps.perDay} steps a day` : `حوالي ${p.steps.perDay} خطوة في اليوم`);
  out.push(read.length ? `${en ? '• Readings' : '• القراءات'}: ${read.join(en ? ', ' : '، ')}.` : en ? '• Readings: none recorded.' : '• القراءات: مفيش قراءات متسجلة.');
  if (p.moodPrivate) out.push(en ? `• Mood: <name> keeps it private.` : f ? '• المزاج: محتفظة بيه لنفسها.' : '• المزاج: محتفظ بيه لنفسه.');
  else if (p.moods) {
    out.push(p.moods.length
      ? `${en ? '• Mood' : '• المزاج'}: ${p.moods.map((m) => span === 'week' ? `${label(m.day, lang)} «${LABEL[lang][m.mood]}»` : `«${LABEL[lang][m.mood]}»`).join(en ? ', ' : '، ')}.`
      : en ? '• Mood: no answers to the daily question.' : f ? '• المزاج: ما ردتش على السؤال اليومي.' : '• المزاج: ما ردش على السؤال اليومي.');
  }
  return out.join('\n');
}
