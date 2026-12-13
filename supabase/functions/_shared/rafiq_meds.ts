// Rafiq chat: the medicine check on every model reply (founder, 2026-12-04). Pure; tested
// in tests/rafiqChatServer.test.ts.
//
// Any medicine name or time in a reply must match the elder's OWN list (CONTEXT, from
// the active medication reminders) exactly:
//   • a medicine name that is not on the list is a slip, unless the elder wrote it in
//     this message (Rafiq may repeat it) AND no time is attached to it
//   • in a sentence about medicine, every time must be one of the listed times of the
//     medicine named in that sentence (or of any listed medicine when none is named);
//     with an empty list, any time is a slip. A time the elder wrote is allowed.
// The server redoes a reply with slips ONCE (medsFix); if the redo still slips, it sends
// medsSafeLine: no names, no times.
import { type Gender, type Lang, normalise } from './crisis.ts';

export type Med = { name: string; times: string[] };       // times "HH:MM"

const toLatinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));

/** Common brand + generic names in Egypt, Latin and Arabic spellings. Used only to SPOT
 *  medicine names in a reply; the elder's list decides what is allowed. */
const LEXICON: Record<string, string[]> = {
  concor: ['كونكور'], glucophage: ['جلوكوفاج', 'جلوكوفاچ'], aspocid: ['اسبوسيد'], aspirin: ['اسبرين'],
  ator: ['اتور'], lipitor: ['ليبيتور'], crestor: ['كريستور'], panadol: ['بنادول'], augmentin: ['اوجمنتين'],
  brufen: ['بروفين'], cataflam: ['كتافلام', 'كتافلم'], voltaren: ['فولتارين'], amaryl: ['اماريل'],
  diamicron: ['دياميكرون'], galvus: ['جالفس'], januvia: ['جانوفيا'], lasix: ['لازكس', 'لاسكس'],
  norvasc: ['نورفاسك'], capoten: ['كابوتين'], tritace: ['ترايتاس'], plavix: ['بلافكس'], nexium: ['نكسيوم'],
  antinal: ['انتينال'], insulin: ['انسولين'], metformin: ['ميتفورمين'], amlodipine: ['املوديبين'],
  bisoprolol: ['بيسوبرولول'], atorvastatin: ['اتورفاستاتين'], warfarin: ['وارفارين'], marevan: ['ماريفان'],
  eltroxin: ['التروكسين'], omeprazole: ['اوميبرازول'], losartan: ['لوسارتان'], cozaar: ['كوزار'],
  diovan: ['ديوفان'], exforge: ['اكسفورج'], aldomet: ['الدوميت'], zyloric: ['زيلوريك'], ketofan: ['كيتوفان'],
};
const SUFFIXES = /(olol|pril|sartan|statin|formin|dipine|azole|mycin|cillin|prazole|gliptin|flozin|tidine|oxacin|cycline|semide|thiazide)$/i;
/** Latin words that are never medicine names in a reply. */
const NOT_MEDS = new Set(['rafiq', 'salem', 'salim', 'ok', 'okay', 'app', 'sos', 'whatsapp', 'google', 'band', 'mg', 'ml', 'am', 'pm']);
const EN_COMMON = new Set(['the', 'your', 'you', 'and', 'for', 'with', 'take', 'time', 'today', 'morning', 'evening', 'night', 'noon',
  'medicine', 'medicines', 'pill', 'pills', 'tablet', 'tablets', 'dose', 'doses', 'doctor', 'pharmacist', 'list', 'reminder', 'reminders']);

const MED_SENTENCE_AR = /(دوا|دواء|ادوي|حبايه|حبه|حبوب|برشام|علاج|جرعه|كبسول|شراب|حقنه|انسولين)/;
const MED_SENTENCE_EN = /\b(medicine|medication|meds|pill|pills|tablet|tablets|dose|doses|capsule|insulin)\b/i;
// A dose guess: "you took your morning medicine, it seems?" (GLM fallback, live 2026-12-08).
// Whether a dose was taken comes only from the dose list; a hedged "took / missed" is a guess.
const W = (alts: string) => new RegExp(`(?:^|\\s)[وف]?(?:${alts})(?=\\s|$|[،,])`);   // whole Arabic words (normalised)
const DOSE_CLAIM_AR = W('خدت|اخدت|خدتي|اخدتي|اخد|اخده|خدته|خدتها|شربت|شربتي|نسيت|نسيتي|فاتك|فاتتك|اتاخد|اتاخدت|ماخدتش|مخدتش|ماخدش|مخدش');
const DOSE_CLAIM_EN = /\b(took|taken|missed|forgot|forgotten|skipped)\b/i;
const GUESS_AR = W('علي ما يبدو|علي ما اظن|علي ما اعتقد|شكلك|شكله|شكلها|باين|غالبا|اكيد|اظن|اعتقد|يمكن|تقريبا|مش كده|صح');
const GUESS_EN = /\b(seems?|seemingly|apparently|probably|likely|i guess|i think|i believe|must have|maybe|perhaps|looks like|didn't you|haven't you)\b/i;

const lc = (s: string) => s.toLowerCase();

/** The spellings that count as the listed medicine `name` (Latin + known Arabic). */
function spellings(name: string): string[] {
  const k = lc(name).trim();
  return [k, ...(LEXICON[k] ?? []).map((a) => normalise(a).trim())];
}

function hasWord(hay: string, word: string): boolean {
  if (!word) return false;
  if (/^[a-z0-9 ]+$/.test(word)) return new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`, 'i').test(hay);
  return hay.includes(` ${word} `) || hay.startsWith(`${word} `) || hay.endsWith(` ${word}`) || hay === word;
}

/** Medicine-looking names in a piece of text that are NOT on the list. */
function unlistedNames(sentence: string, norm: string, listed: Set<string>, lang: Lang, medSentence: boolean): string[] {
  const out = new Set<string>();
  for (const [latin, ars] of Object.entries(LEXICON)) {
    if (listed.has(latin)) continue;
    if (hasWord(lc(sentence), latin) || ars.some((a) => hasWord(norm, normalise(a).trim()))) out.add(latin);
  }
  for (const w of lc(sentence).match(/[a-z][a-z-]{2,}/g) ?? []) {
    if (listed.has(w) || NOT_MEDS.has(w) || LEXICON[w]) continue;
    if (SUFFIXES.test(w)) { out.add(w); continue; }
    // In an Arabic reply, a Latin word in a medicine sentence is a medicine name.
    if (lang === 'ar' && medSentence && !EN_COMMON.has(w)) out.add(w);
  }
  return [...out];
}

/** Times written in a sentence → [hour candidates (24h), minutes | null]. */
type Said = { hours: number[]; min: number | null; raw: string };
const PERIOD_PM = /^(pm|p\.m\.|الضهر|الظهر|العصر|المغرب|بالليل|بليل|مساء|مساءا|مساءً|ليلا|بعد الضهر|بعد الظهر)/;
const PERIOD_AM = /^(am|a\.m\.|الصبح|صباحا|صباحًا|الفجر)/;
export function timesIn(sentence: string): Said[] {
  const s = toLatinDigits(sentence).toLowerCase();
  const out: Said[] = [];
  const re = /(الساعه|الساعة|ساعه|ساعة|\bat\b|\baround\b)?\s*(\d{1,2})(?:[:.٫](\d{2}))?\s*(.{0,12})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const [, lead, hS, mS, tail] = m;
    const after = tail.trimStart();
    const pm = PERIOD_PM.test(after), am = PERIOD_AM.test(after);
    if (!lead && !mS && !pm && !am) continue;                 // a plain number (dose, count)
    if (/^(mg|مجم|مم|ملي|ml|%|٪|جرام|g\b)/.test(after)) continue;
    const h = Number(hS);
    if (h > 24) continue;
    const hours = pm ? [h < 12 ? h + 12 : h] : am ? [h % 12] : h === 12 ? [12, 0] : [h % 24, (h + 12) % 24];
    out.push({ hours, min: mS ? Number(mS) : null, raw: m[0].trim() });
  }
  return out;
}

const matchesTime = (said: Said, listed: string[]) => listed.some((t) => {
  const [hh, mm] = t.split(':').map(Number);
  return said.hours.includes(hh) && (said.min === null ? true : said.min === mm);
});

/** What is wrong with the medicine names/times in a reply (empty = fine). */
export function medSlips(reply: string, meds: Med[], elderText: string, lang: Lang): string[] {
  // Placeholders (<name>, <caregiver>, <c1>…) are filled in later; "name" is not a medicine.
  // Arabic "أدوية <name>" was flagged as an unlisted medicine, so every such reply fell back
  // to the fixed line (live, 2026-12-07).
  reply = reply.replace(/<[a-z][a-z0-9_]*>/gi, ' ');
  const listed = new Map<string, Med>();
  for (const m of meds) listed.set(lc(m.name).trim(), m);
  const listedKeys = new Set(listed.keys());
  const elderNorm = normalise(elderText), elderLc = lc(toLatinDigits(elderText));
  const elderTimes = timesIn(elderText);
  const slips: string[] = [];

  for (const sentence of reply.split(/[.!?؟\n]+/).map((x) => x.trim()).filter(Boolean)) {
    const norm = normalise(sentence);
    const named = [...listed.entries()].filter(([k]) => spellings(k).some((sp) => /^[a-z0-9 ]+$/.test(sp) ? hasWord(lc(sentence), sp) : hasWord(norm, sp)));
    const medSentence = named.length > 0 || (lang === 'ar' ? MED_SENTENCE_AR.test(norm) : MED_SENTENCE_EN.test(sentence)) || MED_SENTENCE_AR.test(norm);
    const unknown = unlistedNames(sentence, norm, listedKeys, lang, medSentence);
    const times = medSentence || unknown.length ? timesIn(sentence) : [];
    const ownTime = (t: Said) => elderTimes.some((e) => e.hours.some((h) => t.hours.includes(h)));

    for (const u of unknown) {
      const elderSaidIt = hasWord(elderLc, u) || (LEXICON[u] ?? []).some((a) => hasWord(elderNorm, normalise(a).trim()));
      if (!elderSaidIt) slips.push(`name:${u}`);
      else if (times.some((t) => !ownTime(t))) slips.push(`time_for_unlisted:${u}`);
    }
    if (!medSentence) continue;
    if ((DOSE_CLAIM_AR.test(norm) && GUESS_AR.test(norm)) || (DOSE_CLAIM_EN.test(sentence) && GUESS_EN.test(sentence))) slips.push('dose_guess');
    const allowed = named.length ? named.flatMap(([, m]) => m.times) : meds.flatMap((m) => m.times);
    for (const t of times) {
      if (ownTime(t)) continue;
      if (!allowed.length || !matchesTime(t, allowed)) slips.push(`time:${t.raw}`);
    }
  }
  return [...new Set(slips)];
}

/** The one-line correction for the single retry after a medicine slip. */
export function medsFix(meds: Med[]): string {
  const doses = ' Never guess whether a dose was taken or missed: say only what CONTEXT\'s dose list shows, or that you don\'t know.';
  return meds.length
    ? 'Your last draft named a medicine or a time that is NOT in CONTEXT\'s medicine list, or guessed about a dose. Rewrite it: use ONLY the medicine names and times exactly as listed, or none at all. Never guess which medicine the person means.' + doses + ' Same warmth, same length.'
    : 'Your last draft named a medicine or a time, but this person has NO medicines in the app. Rewrite it without any medicine name or time: say the list in the app is empty and suggest asking the doctor or pharmacist.' + doses + ' Same warmth, same length.';
}

/** Sent when the redo still slips: no names, no times. */
export function medsSafeLine(lang: Lang, gender: Gender): string {
  if (lang === 'en') return 'Your medicine times are on the Medicines screen in the app 🌿 For any question about a medicine, please ask your doctor or pharmacist.';
  return gender === 'f'
    ? 'مواعيد أدويتك مكتوبة في شاشة الأدوية في التطبيق يا حاجة 🌿 ولو عندك أي سؤال عن دوا، اسألي الدكتور أو الصيدلي.'
    : 'مواعيد أدويتك مكتوبة في شاشة الأدوية في التطبيق يا حاج 🌿 ولو عندك أي سؤال عن دوا، اسأل الدكتور أو الصيدلي.';
}

/** D2 (medicine-box photo): the elder's listed medicine whose name matches the name read
 *  off the box (Latin or Arabic, brand spellings from LEXICON), or null. */
export function matchMedicine(read: string, meds: Med[]): Med | null {
  const r = normalise(toLatinDigits(read)).trim();
  if (!r) return null;
  const aliasesOf = (s: string): Set<string> => {
    const n = normalise(s).trim();
    const out = new Set<string>([n]);
    for (const [latin, ars] of Object.entries(LEXICON)) {
      if (hasWord(n, latin) || ars.some((a) => hasWord(n, normalise(a).trim()))) { out.add(latin); for (const a of ars) out.add(normalise(a).trim()); }
    }
    return out;
  };
  const readAliases = aliasesOf(r);
  for (const m of meds) {
    const listed = aliasesOf(m.name);
    for (const a of listed) {
      if (!a) continue;
      if (readAliases.has(a) || hasWord(r, a)) return m;
    }
  }
  return null;
}
