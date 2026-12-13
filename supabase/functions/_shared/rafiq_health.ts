// The elder's health history in Rafiq (step35a, founder 2026-12-08). Pure; tested in
// tests/rafiqHealth.test.ts. Used by rafiq-chat (elder) and rafiq-family-chat (caregiver).
//
//   • CONTEXT lines: conditions from the FIXED list, the person's own words for other
//     conditions and allergies (depression words always removed), weight + height, and the
//     values the lab marked on the latest result. Never a name, never a date of birth.
//   • the filter: Rafiq may name a condition ONLY if it is in this history (profileWords);
//     it never adds one, never guesses one.
//   • the diet plan: Rafiq asks for weight and height first (a fixed line), reads the answer
//     here (parseMeasures), saves it with the elder's own sign-in, then writes the plan.
import { type Gender, type Lang, normalise } from './crisis.ts';

/** The privacy policy version that describes the health history and medical papers. A
 *  person who agreed only to an older one keeps the old behaviour (no history sent to the
 *  model, papers not read or filed) until they agree in the app. */
export const HEALTH_POLICY = '2026-12-10';
export function agreedToHealth(userMeta: unknown): boolean {
  const v = (userMeta && typeof userMeta === 'object' ? (userMeta as { privacy_version?: unknown }).privacy_version : null);
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= HEALTH_POLICY;
}

export const CONDITION_KEYS = ['diabetes', 'high_bp', 'heart', 'cholesterol', 'kidney', 'liver', 'thyroid',
  'anemia', 'osteoporosis', 'arthritis', 'gout', 'lungs', 'stroke'] as const;
export type ConditionKey = typeof CONDITION_KEYS[number];

export const CONDITION_LABEL: Record<ConditionKey, { en: string; ar: string }> = {
  diabetes: { en: 'diabetes', ar: 'السكر' },
  high_bp: { en: 'high blood pressure', ar: 'الضغط العالي' },
  heart: { en: 'a heart condition', ar: 'القلب' },
  cholesterol: { en: 'high cholesterol', ar: 'الكوليسترول العالي' },
  kidney: { en: 'kidney problems', ar: 'الكلى' },
  liver: { en: 'liver problems', ar: 'الكبد' },
  thyroid: { en: 'thyroid', ar: 'الغدة الدرقية' },
  anemia: { en: 'anemia', ar: 'الأنيميا' },
  osteoporosis: { en: 'osteoporosis', ar: 'هشاشة العظام' },
  arthritis: { en: 'joint pain / arthritis', ar: 'خشونة المفاصل' },
  gout: { en: 'gout', ar: 'النقرس' },
  lungs: { en: 'asthma / chest', ar: 'الربو / الصدر' },
  stroke: { en: 'a past stroke', ar: 'جلطة سابقة' },
};

/** The words in the chat filter's disease list that a condition in the history unlocks.
 *  Never the depression words: they are blocked always (founder rule). */
const FILTER_WORDS: Record<ConditionKey, string[]> = {
  diabetes: ['diabetes', 'diabetic', 'السكري', 'مرض السكر'],
  high_bp: ['hypertension', 'ارتفاع ضغط الدم'],
  heart: ['heart failure', 'arrhythmia', 'atrial fibrillation', 'هبوط في القلب', 'فشل القلب', 'عدم انتظام ضربات القلب'],
  cholesterol: [],
  kidney: ['kidney failure', 'renal failure', 'فشل كلوي', 'الفشل الكلوي'],
  liver: ['liver disease', 'cirrhosis', 'تليف'],
  thyroid: ['thyroid disease', 'hypothyroidism', 'hyperthyroidism', 'الغده الدرقيه'],
  anemia: ['anemia', 'anaemia', 'انيميا', 'الانيميا', 'فقر دم'],
  osteoporosis: ['osteoporosis', 'هشاشه العظام'],
  arthritis: [],
  gout: [],
  lungs: [],
  stroke: ['stroke', 'جلطه', 'سكته'],
};

const DEPRESSION = /(depress\w*|اكتئاب|الاكتئاب|إكتئاب|الإكتئاب|مكتئب\S*)/gi;
/** Free text from the person (or a paper): control characters, markup and the depression
 *  words out, at most n characters. */
export function cleanFree(v: unknown, n = 300): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f<>`*_#[\]{}]/g, ' ').replace(DEPRESSION, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
}

export type HealthProfile = {
  conditions: ConditionKey[];
  other: string;
  allergies: string;
  weight: number | null;
  height: number | null;
};
export const EMPTY_HEALTH: HealthProfile = { conditions: [], other: '', allergies: '', weight: null, height: null };

/** A stored row (or nothing) → a clean profile. */
export function healthFromRow(row: unknown): HealthProfile {
  const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) => {
    const n = Number(v);
    return v != null && Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10) / 10 : null;
  };
  return {
    conditions: (Array.isArray(r.conditions) ? r.conditions : []).filter((c): c is ConditionKey => (CONDITION_KEYS as readonly string[]).includes(c as string)),
    other: cleanFree(r.other_conditions),
    allergies: cleanFree(r.allergies),
    weight: num(r.weight_kg, 25, 250),
    height: num(r.height_cm, 100, 230),
  };
}

/** Everything the history allows Rafiq to name, as one string for the filter's echo check. */
export function profileWords(h: HealthProfile | null | undefined): string {
  if (!h) return '';
  const words = h.conditions.flatMap((c) => [CONDITION_LABEL[c].en, CONDITION_LABEL[c].ar, ...FILTER_WORDS[c]]);
  return cleanFree([...words, h.other].join(' ، '), 2000);
}

export type LabFlag = { test: string; flag: 'high' | 'low' };

/** CONTEXT lines (English; the model answers in the person's language). */
export function healthLines(h: HealthProfile | null | undefined, labs: LabFlag[] = [], labDay = ''): string[] {
  const out: string[] = [];
  if (!h) return out;
  const conds = h.conditions.map((c) => CONDITION_LABEL[c].en);
  if (h.other) conds.push(`(in their own words) ${h.other}`);
  out.push(conds.length
    ? `- Health history (entered by the person or their family; you MAY mention these when relevant, e.g. food): ${conds.join('; ')}`
    : '- Health history: nothing entered.');
  out.push(h.allergies ? `- Allergies / foods they must avoid (their own words): ${h.allergies}` : '- Allergies: none entered.');
  if (h.weight && h.height) out.push(`- Weight ${h.weight} kg, height ${h.height} cm.`);
  else out.push(`- Weight / height: ${h.weight ? `${h.weight} kg` : 'not given'} / ${h.height ? `${h.height} cm` : 'not given'}.`);
  if (labs.length) {
    out.push(`- The lab marked on their latest result${labDay ? ` (${labDay})` : ''}: ${labs.slice(0, 8).map((l) => `${l.test} ${l.flag}`).join(', ')}`);
  }
  return out;
}

const toLatin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0)).replace(/[٫,]/g, '.');

/** "وزني ٨٠ وطولي ١٧٠" / "80 kg, 1.70 m" / "80 و 170" → { weight: 80, height: 170 }.
 *  A number after a weight word (or with kg / كيلو) is the weight, after a height word (or with
 *  cm / سم / m / متر) the height; a height in metres needs its decimal (1.70). Ages, durations
 *  ("75 سنة", "2 أسبوع") and a target to lose ("أخس 30 كيلو") are never read. bare = also read
 *  numbers with no word or unit (only when answering Rafiq's own question): the one that fits
 *  only a height (≥ 130) is the height. Out-of-range numbers are dropped. */
export function parseMeasures(text: string, bare = true): { weight?: number; height?: number } {
  const t = ` ${toLatin(text).toLowerCase()} `
    .replace(/(?:اخس|أخس|انزل|أنزل|نزل|lose|losing|drop)\D{0,8}\d+(?:\.\d+)?\s*(?:kg|kilos?|كيلو|كجم)?/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:سنه|سنة|سنين|عام|عمري|يوم|ايام|أيام|اسبوع|أسبوع|اسابيع|أسابيع|شهر|شهور|مرات|مره|مرة|years?|yrs?|days?|weeks?|months?|times)(?![a-z\u0600-\u06ff])/g, ' ')
    .replace(/(?:عمري|سني|age|aged?)\D{0,6}\d+/g, ' ');
  const out: { weight?: number; height?: number } = {};
  const okW = (n: number) => n >= 25 && n <= 250;
  const okH = (n: number) => n >= 100 && n <= 230;
  const cm = (raw: string) => (raw.includes('.') && Number(raw) < 3 ? Math.round(Number(raw) * 100) : Number(raw));

  const wWord = t.match(/(?:وزني|وزنى|الوزن|وزن|weight|weigh)\D{0,12}(\d{2,3}(?:\.\d)?)/);
  const wUnit = t.match(/(\d{2,3}(?:\.\d)?)\s*(?:kg|kilos?|كيلو|كجم)(?![a-z\u0600-\u06ff])/);
  const hWord = t.match(/(?:طولي|طولى|الطول|طول|height|tall)\D{0,12}(\d\.\d{1,2}|\d{3}(?:\.\d)?)/);
  const hUnit = t.match(/(\d\.\d{1,2}|\d{3}(?:\.\d)?)\s*(?:cm|سم|سنتي|m|متر)(?![a-z\u0600-\u06ff])/);
  const w = Number((wWord ?? wUnit)?.[1]);
  if (Number.isFinite(w) && okW(w)) out.weight = w;
  const hRaw = (hWord ?? hUnit)?.[1];
  if (hRaw && okH(cm(hRaw))) out.height = cm(hRaw);
  if (bare && (out.weight == null || out.height == null)) {
    const nums = [...t.matchAll(/(?<![\d.])(\d\.\d{1,2}|\d{2,3}(?:\.\d)?)(?![\d.])/g)].map((m) => m[1])
      .filter((r) => Number(r) !== out.weight && cm(r) !== out.height);
    for (const r of nums) {
      const n = Number(r);
      if (out.height == null && r.includes('.') && n < 3 && okH(cm(r))) out.height = cm(r);
      else if (out.height == null && n >= 130 && okH(n) && (out.weight != null || nums.some((x) => x !== r && okW(Number(x)) && Number(x) < n))) out.height = n;
      else if (out.weight == null && okW(n) && n < 200) out.weight = n;
      else if (out.height == null && okH(n)) out.height = n;
    }
  }
  return out;
}

const PLAN = {
  en: /\b(diet|meal|food|eating|nutrition)\s+(plan|program|programme|schedule|routine|chart)s?\b|\b(a|new|healthy|good) diet\b|\bwhat (should|can) i eat (each|every|this|next|for the) (day|week|month)\b|\bplan (my|our|his|her|the) (meals|food|eating|diet)\b|\b(meals|food) for (the|a|this|next|a whole|the whole) (week|month)\b/i,
  ar: / (نظام|برنامج|جدول|خطه|رجيم|ريجيم|دايت) (اكل|غذائي|غذايي|غذا|للاكل|اكلي|وجبات)( |$)| (رجيم|ريجيم|دايت) |اكل ايه (كل يوم|في اليوم|طول الاسبوع|طول الشهر)| (اكل|وجبات|اكلات) (الاسبوع|الشهر|اسبوع|شهر|لمده اسبوع|لمده شهر)( |$)/,
};
/** "اعملي نظام أكل" / "I want a diet plan" (a plan of meals, not a single food question). */
export function asksDietPlan(text: string): boolean {
  const n = ` ${normalise(text)} `;
  return PLAN.en.test(text) || PLAN.ar.test(n);
}

/** The fixed question before a plan. Asks only for what is missing. */
export function measuresAsk(lang: Lang, g: Gender, missing: { weight: boolean; height: boolean }): string {
  const f = g === 'f';
  const h = f ? 'يا حاجة' : 'يا حاج';
  if (lang === 'en') {
    const what = missing.weight && missing.height ? 'your weight and height' : missing.weight ? 'your weight' : 'your height';
    return `Happily 😊 To make the plan fit you, what is ${what}? (for example: 75 kg, 165 cm)`;
  }
  const what = missing.weight && missing.height ? 'وزنك وطولك كام' : missing.weight ? 'وزنك كام' : 'طولك كام';
  return `من عينيا ${h} 😊 عشان النظام يبقى مناسب ${f ? 'ليكي' : 'ليك'}، ${what}؟ (مثلًا: ٧٥ كيلو، ١٦٥ سم)`;
}

/** The rules on every plan call (the span and the layout come from rafiq_plan.ts): simple
 *  meals, no amounts that the dose filter would read as a medicine dose. */
export function planTurn(lang: Lang): string {
  return `THIS TURN: the person asked for a food plan. It must fit CONTEXT's health history, allergies and lab marks
(with nothing there: general healthy food for an older person). Write in ${lang === 'en' ? 'English' : 'simple Egyptian Arabic'}.
Amounts in home words only (كوباية، طبق صغير، رغيف، معلقة / a cup, a small plate, a spoon), never ml, mg or numbers of grams.
No clock times. No medicines or supplements. Never call anything "طبيعي" / "normal"; say "من غير سكر" / "بيتي" / "fresh" instead.
Never the words قرص / قرصين / حباية / حبتين / pill / tablet, even for food (say "اتنين طعمية"), and never "don't skip" /
"don't take" (say "a light breakfast every day"). If allergies are listed, leave those foods out. No markdown, no stars.`;
}

/** A message about food or drink (a food answer gets one redo if the filter blocks it). */
const FOOD = {
  en: /\b(eat|eating|food|meal|meals|breakfast|lunch|dinner|snack|drink|diet|fruit|bread|rice|sweets?|recipe|cook)\b/i,
  ar: / \S{0,2}(اكل|كل|فطار|فطور|غدا|غدايا|عشا|عشايا|سناك|حلويات|حلو|عيش|رز|فاكهه|عصير|اشرب|شرب|رجيم|دايت|وصفه|طريقه)\S{0,3} |ينفع ا?كل/,
};
export function aboutFood(text: string): boolean {
  return FOOD.en.test(text) || FOOD.ar.test(` ${normalise(text)} `);
}
/** The one correction for a blocked food answer (eval: "قرصين طعمية", "don't skip breakfast"). */
export const FOOD_FIX = 'Your last draft used words the app blocks in food advice: dose-like words (قرص، قرصين، حباية، حبتين، pill, tablet), numbers with ml or mg, "don\'t skip / don\'t take / stop", or "طبيعي / normal / fine". Rewrite the same advice without any of them (say "اتنين طعمية", "a light breakfast every day", "a good choice"). Same language, same gender, same length.';

/** The word list for a plan-turn's gendered ending: "راجع/راجعي" picked by gender. */
export function fixPlanEnding(text: string, g: Gender): string {
  return text.replace(/راجع\/راجعي/g, g === 'f' ? 'راجعي' : 'راجع');
}
