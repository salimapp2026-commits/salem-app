// "Did he eat?" (Adam, 2026-12-14, step37a). The elder tells Rafiq «كلت كشري»; a family member asks
// Rafiq «هو كل؟» and gets the fact: which meal, what, when. Never the elder's message.
//
// Elder side (rafiq-chat): the first time, Rafiq asks "if your family asks me, may I tell them?"
// (Yes / No buttons, rafiq_actions kind 'share_meals'). Only after a Yes is anything stored
// (rafiq_ate). «متقولش لأهلي أكلت إيه» turns it off and deletes what was stored.
// Family side (rafiq-family-chat): like the mood, the MODEL writes <ate> and the app fills it in,
// read with the CAREGIVER's own sign-in (rafiq_family_ate checks the Yes and the permission).
// Not sent to the model on the family side; never logged.
import { type Gender, type Lang, normalise } from './crisis.ts';
import { isQuestion, mentionsMedicine } from './rafiq_prompt.ts';

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };
export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type Meal = { day: string; slot: Slot | null; ate: boolean; food: string | null };

// ── The elder says it ─────────────────────────────────────────────────────────
const ATE = {
  ar: / [وف]?(كلت|اكلت|فطرت|اتغديت|اتعشيت|اتسحرت) /,
  en: /\bi(?:'ve|’ve| have)?(?: just| already)? (?:ate|eaten|had (?:my |a |some )?(?:breakfast|lunch|dinner|supper|snack|food))\b/i,
};
const NOT = {
  ar: / (ما|لسه ما)? ?[وف]?(ما|م)?(ا?كلتش|فطرتش|ا?تغدي?تش|ا?تعشي?تش) /,
  en: /\bi (?:haven'?t|haven’t|have not|didn'?t|didn’t|did not) (?:eaten|eat|had (?:breakfast|lunch|dinner|anything))\b/i,
};
/** Their own words say they ate (or haven't). Each part of the message on its own, so
 *  «كلت كشري، ينفع مع الضغط؟» counts and «هو أنا كلت؟» doesn't. */
export function saysAte(text: string): boolean {
  return (text.match(/[^.،,؟?!\n]+[.،,؟?!]?/g) ?? []).some((part) => {
    if (isQuestion(part)) return false;
    const n = normalise(part);
    return ATE.ar.test(n) || NOT.ar.test(n) || ATE.en.test(part) || NOT.en.test(part);
  });
}
/** Rafiq's last message asked whether they ate (often a family member's «كلت ولا لسه؟», relayed). */
export function askedIfAte(rafiq: string | null | undefined): boolean {
  // The part that names eating is itself the question: not Rafiq's own «لو حد سألني كلت ولا لسه، أقوله؟».
  return ((rafiq ?? '').match(/[^.،,؟?!\n]+[.،,؟?!]?/g) ?? []).some((t) => /[؟?]$/.test(t) && (/ [وف]?(كلت|كلتي|اكلت|اكلتي|فطرت|فطرتي|اتغديت|اتغديتي|اتعشيت|اتعشيتي) /.test(normalise(t))
    || /\b(did you|have you)\b[^.?!]{0,30}\b(eat|eaten|breakfast|lunch|dinner)\b/i.test(t)));
}
/** Is this message about having eaten? Then 'said' (their words) or 'answer' (to that question). */
export function ateSignal(text: string, lastRafiq: string | null): 'said' | 'answer' | null {
  if (!text.trim()) return null;
  if (saysAte(text)) return 'said';
  const words = normalise(text).trim().split(' ').length;
  return askedIfAte(lastRafiq) && !isQuestion(text) && words <= 6 ? 'answer' : null;
}

export const ATE_PROMPT = `An older person tells their companion app about a meal. Return ONLY JSON:
{"meals":[{"day":"today|yesterday|other","slot":"breakfast|lunch|dinner|snack"|null,"ate":true|false,"food":"<what they ate, max 5 words, their words>"|null}]}
Only what THEY already ate, or say they have NOT eaten (ate:false). Never a plan, a wish, a habit, food they cooked or
someone else ate. Never a medicine. Never people's names. slot only if they say it (فطرت = breakfast, اتغديت = lunch, اتعشيت = dinner). If unclear: {"meals":[]}.
"كلت كشري" → {"meals":[{"day":"today","slot":null,"ate":true,"food":"كشري"}]}
"اتغديت ملوخية مع حنين وخدت الدوا" → {"meals":[{"day":"today","slot":"lunch","ate":true,"food":"ملوخية"}]}
"لسه ما كلتش" → {"meals":[{"day":"today","slot":null,"ate":false,"food":null}]}
"امبارح اتعشيت جبنة" → {"meals":[{"day":"yesterday","slot":"dinner","ate":true,"food":"جبنة"}]}
"كلت علقة من الشغل" → {"meals":[]}
App asked "كلت ولا لسه؟", person "ايوه الحمد لله" → {"meals":[{"day":"today","slot":null,"ate":true,"food":null}]}
App asked "كلت إيه؟", person "فول وطعمية" → {"meals":[{"day":"today","slot":null,"ate":true,"food":"فول وطعمية"}]}`;

/** text and question come already masked (maskPeople). */
export function ateMessages(text: string, question: string | null): Msg[] {
  return [{ role: 'system', content: ATE_PROMPT }, { role: 'user', content: question ? `App asked: ${question}\nPerson: ${text}` : `Person: ${text}` }];
}
const cairo = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);
const back = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

/** The model's JSON, checked. Anything else is dropped. */
export function parseAte(raw: string, saidAt: Date): Meal[] {
  let j: { meals?: unknown };
  try { j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? raw); } catch { return []; }
  const out: Meal[] = [];
  for (const m of (Array.isArray(j?.meals) ? j.meals : []).slice(0, 3) as Record<string, unknown>[]) {
    if (!m || typeof m.ate !== 'boolean' || (m.day !== 'today' && m.day !== 'yesterday')) continue;
    let food = typeof m.food === 'string' ? m.food.replace(/[<>«»"\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    if (mentionsMedicine(food) || /\d{5,}/.test(food)) food = '';
    const day = cairo(saidAt);
    out.push({
      day: m.day === 'today' ? day : back(day, 1),
      slot: ['breakfast', 'lunch', 'dinner', 'snack'].includes(String(m.slot)) ? m.slot as Slot : null,
      ate: m.ate, food: m.ate && food ? food : null,
    });
  }
  return out;
}

// ── The elder's yes ───────────────────────────────────────────────────────────
export function shareAsk(lang: Lang, g: Gender): string {
  if (lang === 'en') return 'If your family asks me whether you ate, may I tell them? Only what you ate and when, never our chat. You can stop it any time: write “don\'t tell my family what I eat”.';
  return g === 'f'
    ? 'لو حد من أهلك سألني كلتي ولا لسه، أقوله؟ هقول أكلتي إيه وإمتى بس، مش كلامنا. وتقدري توقفي ده في أي وقت: اكتبيلي «متقولش لأهلي أكلت إيه».'
    : 'لو حد من أهلك سألني كلت ولا لسه، أقوله؟ هقول أكلت إيه وإمتى بس، مش كلامنا. وتقدر توقف ده في أي وقت: اكتبلي «متقولش لأهلي أكلت إيه».';
}
export function shareReply(on: boolean, lang: Lang, g: Gender): string {
  if (lang === 'en') return on ? 'Alright 😊 If your family asks, I\'ll tell them what you ate.' : 'Alright, I won\'t tell anyone what you eat.';
  const h = g === 'f' ? 'يا حاجة' : 'يا حاج';
  return on ? `تمام ${h} 😊 لو أهلك سألوا، هقولهم أكلت${g === 'f' ? 'ي' : ''} إيه.` : `حاضر ${h}، مش هقول لحد أكلت${g === 'f' ? 'ي' : ''} إيه.`;
}
export const shareFailed = (lang: Lang) => (lang === 'en' ? 'I couldn\'t save that right now 😕 Please try again in a little while.' : 'معرفتش أحفظ ده دلوقتي 😕 جرّب تاني كمان شوية.');
/** «متقولش لأهلي أكلت إيه» / "don't tell my family what I eat". */
export function asksStopSharing(text: string): boolean {
  return / (ما ?تقول(ي)?ش|متقول(ي)?ش|متقولهمش|متقوليلهمش|بلاش تقول(ي)?) .* ?(ب|ال)?(اكل|كلت)/.test(normalise(text))
    || /\b(don'?t|don’t|do not|stop) tell(ing)?\b.{0,40}\b(eat|ate|eating|food|meals?)\b/i.test(text);
}

// ── The family asks ───────────────────────────────────────────────────────────
export const ATE_SLOT = '<ate>';
const SLOT_RE = /<\s*ate\s*>(?:[ \t]*[.،,!])?/gi;
export const hasAteSlot = (t: string) => /<\s*ate\s*>/i.test(t);
export const withoutAteSlot = (t: string) => t.replace(SLOT_RE, ' ').replace(/ {2,}/g, ' ').trim();
export function putAte(reply: string, line: string): string {
  if (!hasAteSlot(reply)) return `${reply.trim()}\n\n${line}`.trim();
  let done = false;
  return reply.replace(SLOT_RE, () => { if (done) return ''; done = true; return line; }).replace(/ {2,}/g, ' ').trim();
}

const WHO = '(هو|هوا|هوه|انه|انو|هل|لسه|الحج|الحاج|بابا|ابويا|جدو)';
const AFTER = '(ايه|اي|ولا|لسه|النهارده|انهارده|امبارح|غدا|الغدا|عشا|العشا|فطار|الفطار)';
const ASK_AR = [
  new RegExp(` ${WHO} ((كل|كال|اكل)|(كل|كال|اكل) حاجه) $`),
  new RegExp(` (كل|كال|اكل|كلت|اكلت) ${AFTER} (?!كويس|ينفع|مناسب|صحي|مفيد)`),
  / (كلت|اكلت|اتغدي|اتغدت|اتعشي|اتعشت|فطر|فطرت|اتسحر|اتسحرت) /,
];
const ASK_EN = /\b(did|has|have) (he|she|they|dad|mom|mum|my \w+|grandpa|grandma|<name>)\b[^.?!]{0,20}\b((eat|eaten)\b(?=\s*(\?|$|yet|today|yesterday|anything|something|well|his|her|breakfast|lunch|dinner))|(had|have) (his |her |a |any )?(breakfast|lunch|dinner|supper|meal|food)\b)|\bwhat did (he|she|they|dad|mom|mum|my \w+) (eat|have for (breakfast|lunch|dinner))\b|\b(he|she) (ate|eaten)\b/i;
/** "Did he eat?" (never "what should he eat?"). Also lets «هو قال لرفيق إنه كل؟» past the
 *  "his chat is private" reply: this one fact is shared, when the elder said yes. */
export function asksAte(text: string): boolean {
  const n = normalise(text);
  return ASK_AR.some((re) => re.test(n)) || ASK_EN.test(text);
}

export type FamilyAte = { state: 'private' } | { state: 'shared'; meals: (Meal & { said_at: string })[] };
// deno-lint-ignore no-explicit-any
type UserDb = { rpc(fn: string, args: unknown): any };
/** user = the caregiver's own sign-in. Not shared, not asked yet, an error: all 'private'. */
export async function familyAte(user: UserDb, elder: string): Promise<FamilyAte> {
  try {
    const { data, error } = await user.rpc('rafiq_family_ate', { p_elder: elder });
    const d = data as { shared?: boolean; meals?: (Meal & { said_at: string })[] } | null;
    return error || d?.shared !== true ? { state: 'private' } : { state: 'shared', meals: Array.isArray(d.meals) ? d.meals : [] };
  } catch { return { state: 'private' }; }
}

const SLOT_NAME = { ar: { breakfast: 'الفطار', lunch: 'الغدا', dinner: 'العشا', snack: 'حاجة خفيفة' }, en: { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', snack: 'a snack' } } as const;
const hm = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

/** What the elder TOLD Rafiq, never "he ate": the app only knows what was said. <name> is filled in after. */
export function ateReply(a: FamilyAte, question: string, lang: Lang, g: Gender, now = new Date()): string {
  const en = lang === 'en';
  const f = g === 'f';
  const he = f ? 'she' : 'he';
  const askHim = en ? `You can call, or write “ask ${f ? 'her what she' : 'him what he'} ate”.` : f ? 'تقدر تكلّمها، أو تكتب «اسألها كلت إيه».' : 'تقدر تكلّمه، أو تكتب «اسأله كل إيه».';
  if (a.state === 'private') return `${en ? `I can't see whether <name> ate.` : `مش باين عندي <name> ${f ? 'أكلت' : 'أكل'} ولا لأ.`} ${askHim}`;
  const n = normalise(question);
  const today = cairo(now);
  const days = / (اسبوع|الاسبوع|الايام) /.test(n) || /\bweek\b/i.test(question) ? [6, 5, 4, 3, 2, 1, 0] : / (امبارح|مبارح) /.test(n) || /\byesterday\b/i.test(question) ? [1] : [0];
  const dayName = (day: string) => day === today ? (en ? 'Today' : 'النهارده') : day === back(today, 1) ? (en ? 'Yesterday' : 'امبارح')
    : new Date(`${day}T12:00:00Z`).toLocaleDateString(en ? 'en-GB' : 'ar-EG', { weekday: 'long', timeZone: 'UTC' });
  const line = (day: string): string | null => {
    const all = a.meals.filter((m) => m.day === day);
    const ate = all.filter((m) => m.ate);
    const last = all[all.length - 1];
    if (!last) return null;
    if (!ate.length) return en ? `${dayName(day)} <name> told Rafiq (${hm(last.said_at)}) that ${he} hadn't eaten yet.` : `${dayName(day)} <name> ${f ? 'قالت' : 'قال'} لرفيق (الساعة ${hm(last.said_at)}) إن${f ? 'ها لسه ما أكلتش' : 'ه لسه ما أكلش'}.`;
    const items = ate.map((m) => {
      const what = m.slot && m.food ? `${SLOT_NAME[lang][m.slot]}: ${m.food}` : m.slot ? SLOT_NAME[lang][m.slot] : m.food ?? '';
      const at = hm(m.said_at);
      return what ? `${what} (${at})` : en ? `at ${at}` : `الساعة ${at}`;
    });
    const plain = ate.every((m) => !m.slot && !m.food);
    const head = en ? `${dayName(day)} <name> told Rafiq ${he} ate` : `${dayName(day)} <name> ${f ? 'قالت' : 'قال'} لرفيق إن${f ? 'ها أكلت' : 'ه أكل'}`;
    return plain ? `${head} (${en ? `said at ${hm(ate[ate.length - 1].said_at)}` : `الساعة ${hm(ate[ate.length - 1].said_at)}`}).` : `${head}: ${items.join(en ? ', ' : '، ')}.`;
  };
  const lines = days.map((d) => line(back(today, d))).filter((x): x is string => !!x);
  if (lines.length) return lines.join('\n');
  const none = days.length > 1 ? (en ? `<name> hasn't told Rafiq about any meals in the last 7 days.` : `<name> ما ${f ? 'قالتش' : 'قالش'} لرفيق عن أي أكل في آخر 7 أيام.`)
    : en ? `<name> hasn't told Rafiq about eating ${days[0] ? 'yesterday' : 'today'}.` : `<name> ما ${f ? 'قالتش' : 'قالش'} لرفيق حاجة عن الأكل ${days[0] ? 'امبارح' : 'النهارده'}.`;
  // Just after midnight "today" is empty: yesterday's is the useful answer.
  const prev = days.length === 1 && days[0] === 0 ? line(back(today, 1)) : null;
  return [none, prev ?? askHim].join(' ');
}
