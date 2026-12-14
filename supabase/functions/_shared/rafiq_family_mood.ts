// "Is he happy?" in the caregiver chat (Adam, 2026-12-13). The MODEL writes the reply and puts
// <mood> where the mood goes; the app fills in the elder's own answer to the daily mood question
// (elder_moods: the tap, never the chat). So the reply is natural and the mood itself is never
// sent to Fireworks: the elder's consent text lists what is sent, and the mood isn't in it.
// Shown ONLY when the elder shares their mood, with the CAREGIVER's own sign-in: the same two
// reads as the check-in card on the caregiver's home. Never logged; in the model's history a
// reply with a mood in it is just <mood> again (familyHistory, provider 'mood').
// Never reads rafiq_mood_signals (what Rafiq noticed in the chat): that stays the elder's.
import { type Gender, type Lang, normalise } from './crisis.ts';

export const MOOD_SLOT = '<mood>';
const SLOT = /<\s*mood\s*>/gi;
export const hasMoodSlot = (t: string) => new RegExp(SLOT.source, 'i').test(t);
export const withoutMoodSlot = (t: string) => t.replace(SLOT, ' ').replace(/ {2,}/g, ' ').trim();
/** The mood line goes where the model put <mood> (once), or at the end if it forgot. */
export function putMood(reply: string, line: string): string {
  if (!hasMoodSlot(reply)) return `${reply.trim()}\n\n${line}`.trim();
  let done = false;
  return reply.replace(new RegExp(`${SLOT.source}(?:[ \\t]*[.،,!])?`, 'gi'), () => { if (done) return ''; done = true; return line; }).replace(/ {2,}/g, ' ').trim();
}

const MOOD = {
  ar: / [وف]?(مبسوط|مبسوطه|سعيد|سعيده|فرحان|فرحانه|زعلان|زعلانه|حزين|حزينه|متضايق|متضايقه|مضايق|مضايقه|مكتيب|مكتيبه|مزاجه|مزاجها|المزاج|نفسيته|نفسيتها|النفسيه|النفسي|نفسيا) /,
  en: /\b(mood|happy|sad|upset|lonely|feeling (down|low|good|better)|mental health|emotionally)\b/i,
};
const HOW = {
  ar: / (طمني|طمنيني|طمنا|طمنونا|اخباره|اخبارها|اخبار) | (هو|هوا|هي|هيا|الحج|الحاج|الحاجه|بابا|ماما|جدو|تيتا) (\S+ )?(عامل|عامله|كويس|كويسه|بخير|تمام) | (عامل|عامله) ايه (الحج|الحاج|الحاجه|بابا|ماما|جدو|تيتا) | (?!ازيك |انت |انتي |اهلا |رفيق |طب |هاي )[^ ]{3,} (عامل|عامله) ايه (?!يا )/,
  en: /\bhow(?:'s|’s| is| has) (he|she|dad|mom|mum|my (dad|mom|mum|father|mother|grandpa|grandma|grandfather|grandmother)|grandpa|grandma)\b(?!'s|’s)|\bis (he|she) (ok|okay|alright|fine|doing)\b/i,
};
/** The family member about themselves. */
const SELF = { ar: / (انا|نفسيتي|مزاجي|حاسس|حاسه) /, en: /\bI('m| am| feel)\b/i };
/** Something else is asked too, so the model answers that part. */
const OTHER = {
  ar: / [وف]?(ال|ب|بال)?(دوا|دواه|دواها|ادويه|ادويته|ادويتها|علاج|علاجه|علاجها|حبايه|ضغط|ضغطه|ضغطها|نبض|نبضه|نبضها|خطوات|قراءات|قراءاته|سكر|ياكل|تاكل|اكل|كل|كلت) /,
  en: /\b(medicines?|pills?|meds|dose|pressure|pulse|heart|steps|readings?|eat|ate|eaten|food)\b/i,
};

/** A backstop: if the model forgot <mood> for one of these, the line goes under its reply.
 *  'only' = just the mood; 'also' = "how is he?" or mood + something else; null = not asked. */
export function asksFamilyMood(text: string): 'only' | 'also' | null {
  const n = normalise(text);
  if (SELF.ar.test(n) || SELF.en.test(text)) return null;
  const mood = MOOD.ar.test(n) || MOOD.en.test(text);
  if (mood) return OTHER.ar.test(n) || OTHER.en.test(text) ? 'also' : 'only';
  return HOW.ar.test(n) || HOW.en.test(text) ? 'also' : null;
}

export type FamilyMood =
  | { state: 'private' } | { state: 'error' }
  | { state: 'shared'; mood: 1 | 2 | 3 | null; day: string | null; today: boolean; concern: boolean };

// deno-lint-ignore no-explicit-any
type UserDb = { rpc(fn: string, args: unknown): any; from(table: string): any };
const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);

/** user = the caregiver's own sign-in. The sharing switch is checked FIRST: the table's own rule
 *  only checks the health permission. */
export async function familyMood(user: UserDb, elder: string, now = new Date()): Promise<FamilyMood> {
  try {
    const s = await user.rpc('rafiq_family_summary', { p_elder: elder });
    const sum = s.data as { chat_enabled?: boolean; mood_shared?: boolean; concern?: { status?: string } | null } | null;
    if (s.error || !sum) return { state: 'error' };
    if (sum.chat_enabled !== true || sum.mood_shared !== true) return { state: 'private' };
    const m = await user.from('elder_moods').select('day, mood').eq('elder_id', elder).order('day', { ascending: false }).limit(1).maybeSingle();
    if (m.error) return { state: 'error' };
    const concern = !!sum.concern && sum.concern.status !== 'closed';
    const row = m.data as { day: string; mood: number } | null;
    const recent = !!row && [1, 2, 3].includes(row.mood) && row.day >= day(new Date(now.getTime() - 7 * 86400_000));
    return { state: 'shared', mood: recent ? row.mood as 1 | 2 | 3 : null, day: recent ? row.day : null, today: recent && row.day === day(now), concern };
  } catch { return { state: 'error' }; }
}

// The words on the elder's own three buttons (rc.mood.*).
const LABEL = { ar: { 3: 'بخير', 2: 'تعبان', 1: 'زعلان' }, en: { 3: 'Good', 2: 'Tired', 1: 'Sad' } } as const;

/** Reports what the elder tapped; never says "fine", never a diagnosis. <name> is filled in after. */
export function moodReply(m: FamilyMood, lang: Lang, g: Gender): string {
  const f = g === 'f';
  const en = lang === 'en';
  if (m.state === 'error') return en ? 'I couldn\'t get <name>\'s mood right now. Please try again in a little while.' : 'معرفتش أجيب مزاج <name> دلوقتي. جرّب تاني كمان شوية.';
  if (m.state === 'private') {
    return en ? `<name> keeps ${f ? 'her' : 'his'} mood private. A call is the best way to know.`
      : f ? '<name> محتفظة بمزاجها لنفسها. أحسن حاجة تكلّمها وتسألها.' : '<name> محتفظ بمزاجه لنفسه. أحسن حاجة تكلّمه وتسأله.';
  }
  const parts: string[] = [];
  const label = m.mood ? LABEL[lang][m.mood] : null;
  if (label && m.today) {
    parts.push(en ? `Today <name> answered the daily mood question: “${label}”.` : f ? `<name> ردت النهارده على سؤال المزاج: «${label}».` : `<name> رد النهارده على سؤال المزاج: «${label}».`);
  } else {
    parts.push(en ? '<name> hasn\'t answered today\'s mood question yet.' : f ? '<name> لسه ما ردتش على سؤال المزاج النهارده.' : '<name> لسه ما ردش على سؤال المزاج النهارده.');
    if (label && m.day) {
      const d = new Date(`${m.day}T12:00:00Z`).toLocaleDateString(en ? 'en-GB' : 'ar-EG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      parts.push(en ? `The last answer was on ${d}: “${label}”.` : `آخر رد كان يوم ${d}: «${label}».`);
    }
  }
  if (m.concern) {
    parts.push(en ? 'Rafiq noticed <name>\'s mood hasn\'t been at its best lately. This is not a diagnosis, but it may be a good time to sit and talk.'
      : 'رفيق لاحظ إن مزاج <name> مش أحسن حاجة الأيام اللي فاتت. ده مش تشخيص، بس ممكن يكون وقت حلو تقعدوا وتتكلموا مع بعض.');
  } else if (m.mood !== 3) {
    parts.push(en ? `A call from you would be nice.` : f ? 'ممكن تكلّمها وتطمن عليها بنفسك.' : 'ممكن تكلّمه وتطمن عليه بنفسك.');
  } else if (m.today) {
    parts.push(en ? `That is ${f ? 'her' : 'his'} own answer; for more, give ${f ? 'her' : 'him'} a call.` : f ? 'ده ردها هي؛ ولو عايز تعرف أكتر كلّمها.' : 'ده رده هو؛ ولو عايز تعرف أكتر كلّمه.');
  }
  return parts.join(' ');
}
