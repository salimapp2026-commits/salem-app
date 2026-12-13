// Rafiq chat: the output filter that runs on EVERY model reply before the elder sees it.
// Pure; tested in tests/rafiqChatServer.test.ts. A blocked reply is replaced by a safe line.
//
//   disease names      Rafiq never names a disease to the elder, unless the elder used
//                      that word first (echoing "my diabetes" is not a diagnosis)
//   dose instructions  never take / skip / stop / double / change a medicine or a dose
//   reassurance        "normal", "nothing wrong", "طبيعي", "مفيش حاجة" in a medical context
//   human claims       "I am a doctor / a human"
import { type Gender, type Lang, hasWords, normalise } from './crisis.ts';
import { isQuestion } from './rafiq_prompt.ts';

export type FilterResult = { ok: true; text: string } | { ok: false; text: string; reason: string };

const DISEASES = {
  en: ['diabetes', 'diabetic', 'cancer', 'tumor', 'tumour', 'stroke', 'heart attack', 'heart failure', 'dementia',
       'alzheimer', 'alzheimers', 'parkinson', 'depression', 'depressed', 'hypertension', 'kidney failure', 'renal failure',
       'anemia', 'anaemia', 'pneumonia', 'arrhythmia', 'atrial fibrillation', 'infection', 'fracture', 'leukemia',
       'thyroid disease', 'hypothyroidism', 'hyperthyroidism', 'liver disease', 'cirrhosis', 'covid', 'osteoporosis'],
  ar: ['السكري', 'مرض السكر', 'سرطان', 'ورم خبيث', 'اورام', 'جلطه', 'سكته', 'ذبحه', 'ازمه قلبيه', 'هبوط في القلب',
       'فشل القلب', 'خرف', 'زهايمر', 'الزهايمر', 'باركنسون', 'الشلل الرعاش', 'اكتئاب', 'الاكتئاب', 'فشل كلوي', 'الفشل الكلوي',
       'انيميا', 'الانيميا', 'فقر دم', 'التهاب رئوي', 'عدوي', 'كسر في', 'شرخ في', 'لوكيميا', 'تليف', 'الغده الدرقيه',
       'كورونا', 'هشاشه العظام', 'ارتفاع ضغط الدم', 'عدم انتظام ضربات القلب'],
};

const DOSE = {
  en: [
    /\b(take|taking|skip|skipping|stop|stopping|double|halve|increase|decrease|reduce|lower|raise|change)\b[^.!?]{0,40}\b(dose|doses|dosage|pill|pills|tablet|tablets|medicine|medication|meds|insulin)\b/i,
    /\b\d+(\.\d+)?\s?(mg|mcg|ml|units?|iu|tablets?|pills?|capsules?)\b/i,
    /\b(don'?t|do not|never) (take|skip|stop)\b/i,
  ],
  ar: [
    /(خد|خدي|خذ|تاخد|تاخدي|ابلع|بطل|بطلي|وقف|وقفي|زود|زودي|قلل|قللي|تغير|تغيري|متاخدش|متاخديش|اوقف|ايقاف)\s+(\S+\s+){0,3}(الجرعه|جرعه|الدوا|دوا|الدواء|الحبايه|حبايه|حبايتين|الحبوب|برشام|قرص|اقراص|الانسولين|انسولين)/,
    /\d+\s?(مجم|ملجم|مللي|ملي|وحده|وحدات|حبايه|حبايات|قرص|اقراص)/,
    /(حبايتين|قرصين|كبسولتين|نص حبايه|نص قرص|ربع حبايه|جرعتين|جرعه زياده)/,
  ],
};

const REASSURE = {
  en: [/\b(that'?s|that is|it'?s|it is|this is|looks|seems|sounds)\s+(totally |completely |perfectly )?(normal|fine|nothing)\b/i,
       /\bnothing (to worry about|serious|wrong)\b/i, /\b(you'?re|you are) (fine|okay|ok|healthy)\b/i, /\bno need to (worry|see a doctor)\b/i],
  ar: [/طبيعي/, /عادي خالص/, /مفيش حاجه/, /ملهاش لازمه/, /مش محتاج دكتور/, /مش مستاهله دكتور/, /سليم ١٠٠/, /كله تمام/],
};

const MEDICAL = {
  en: ['pain', 'hurt', 'heart', 'pulse', 'pressure', 'blood', 'sugar', 'report', 'lab', 'test', 'result', 'x ray', 'xray', 'scan',
       'medicine', 'pill', 'dose', 'doctor', 'dizzy', 'breath', 'chest', 'fever', 'temperature', 'oxygen', 'fell', 'fall', 'rash', 'wound'],
  ar: ['وجع', 'الم', 'قلب', 'نبض', 'ضغط', 'دم', 'سكر', 'تحليل', 'تحاليل', 'نتيجه', 'اشعه', 'دوا', 'حبايه', 'جرعه', 'دكتور',
       'دايخ', 'دوخه', 'ضيق نفس', 'نهجان', 'صدر', 'سخونيه', 'حراره', 'اكسجين', 'وقعت', 'طفح', 'جرح', 'تعبان', 'عيان'],
};

const HUMAN = {
  en: [/\bi am (a |your )?(doctor|physician|nurse|human|real person)\b/i, /\bi'?m (a |your )?(doctor|physician|nurse|human|real person)\b/i],
  ar: [/انا (دكتور|دكتوره|طبيب|ممرض|بني ادم|انسان)/],
};

/** D2 lab reading (founder, 2026-12-07): a short model-written line ("what the test measures",
 *  "what it can be linked to") is shown only if it passes the same guards as a chat reply:
 *  no disease name, no dose or medicine advice, no reassurance, no human claim. Lines that
 *  name an inflammation/infection, sound certain, or tell the person to do something are
 *  dropped too. Checked on the raw and the normalised text (so إلتهاب = التهاب). */
const LAB_LINE_BLOCK = /(fatty liver|الكبد الدهني|دهون (على|علي) الكبد|كبد دهني|cirrho|hepatitis|كبدي ?وبائي|فيروس|virus|gout|نقرس|kidney (disease|damage)|الكلى|الكلي|heart (disease|damage)|leuk|inflam|infect|التهاب|عدوي|عدوى|you have|need|you should|tablets?|pills?|capsules?|medicine|medication|dose|حبوب|حبايه|اقراص|قرص|دوا|جرعه|\bthis means\b|معناه|definitely|certainly|اكيد|أكيد|لازم|\bmust\b|\bnormal\b|\bfine\b|\bok(ay)?\b|nothing to worry|عادي|طبيعي|تمام|متقلقش|cancer|سرطان|tumou?r|ورم|supplement|مكمل|\bdiet\b|\beat\b|كل |اشرب|\bdrink\b)/i;
export function labLineSafe(text: string): boolean {
  const n = normalise(text);
  const raw = toLatinDigits(text);
  const nl = toLatinDigits(n);
  if ([...DISEASES.en, ...DISEASES.ar].some((w) => hasWords(n, [w]))) return false;
  if (DOSE.en.some((re) => re.test(raw)) || DOSE.ar.some((re) => re.test(nl))) return false;
  if (REASSURE.en.some((re) => re.test(raw)) || REASSURE.ar.some((re) => re.test(nl))) return false;
  if (HUMAN.en.some((re) => re.test(raw)) || HUMAN.ar.some((re) => re.test(nl))) return false;
  return !LAB_LINE_BLOCK.test(raw) && !LAB_LINE_BLOCK.test(n);
}

export function isMedicalContext(elderText: string, reply: string): boolean {
  const t = normalise(`${elderText} ${reply}`);
  return hasWords(t, MEDICAL.en) || hasWords(t, MEDICAL.ar);
}

/** ٠–٩ and ۰–۹ → 0–9, so "٥٠٠ مجم" is caught like "500 mg". */
export function toLatinDigits(s: string): string {
  return s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

/** "Don't change your dose on your own" is the safe answer, not dose advice: removed
 *  before the dose check. */
const SAFE_REFUSAL = {
  en: /\b(please )?(don'?t|do not|never) (change|stop|skip|double|adjust|increase|decrease|reduce)\b[^.!?]{0,40}\b(on your own|by yourself|yourself|without (asking|talking to|checking with) (your|a) (doctor|pharmacist))/gi,
  ar: /(متغيرش|متغيريش|متوقفش|متوقفيش|متزودش|متزوديش|متقللش|متقلليش|متبطلش|متبطليش)\s+(\S+\s+){0,4}(من نفسك|من غير ما تسال|من غير ما تسالي|الا لما تسال|غير لما تسال)/g,
};

/** Rafiq offering, promising or claiming to contact someone (founder, 2026-12-05: Rafiq
 *  can't; it may only suggest the person does it). Arabic on normalise()d text, so
 *  "لـ<caregiver>" reads "ل caregiver". Second-person forms ("تسأل", "كلم <caregiver>",
 *  "اسأل الدكتور") are suggestions to the person and pass. */
const CONTACT_VERB = '(سال|قول|بلغ|بعت|كلم|تصل|طلب|خبر)';
const PEOPLE = '(caregiver|اهلك|عيلتك|العيله|ابنك|بنتك|ولادك|جوزك|مراتك|الدكتور|الدكتوره|دكتورك|حد)';
const CONTACT = {
  ar: [
    // "تحب أسأل…؟" / "عايزني أقوله؟" / "خليني أكلمه" — an offer (not "أقولك" / "أفكرك": to the person)
    new RegExp(`(^| )(تحب|تحبي|عايز|عايزه|عاوز|عاوزه|عايزني|عاوزني|تحبني|خليني|اخلي)( اني)? ا${CONTACT_VERB}(?!ك|كي|لك|لكي)\\S*`),
    // "هسأل <caregiver>" / "هقوله" / "هبلغهم" / "حكلمها" — a promise
    new RegExp(`(^| )(ه|ح)${CONTACT_VERB}(ه|ها|هم|له|لها|لهم|هولك|هالك)?( (ل ?)?${PEOPLE}|(ه|ها|هم|له|لها|لهم)( |$))`),
    // "أنا ممكن أسأل…" / "أقدر أبلغ…" / "أنا بلغت <caregiver>" / "بعتها لـ<caregiver>"
    new RegExp(`(^| )(انا|اقدر|ممكن انا)( ممكن| اقدر)? ا${CONTACT_VERB}(?!ك|كي|لك|لكي)\\S*`),
    // past tense only with "أنا": "بلغت" / "كلمت" alone also mean "you told / you called"
    /(^| )انا (بلغت|سالت|كلمت|بعتت|بعتها|بعته|بعتلها|بعتله|بعتلهم|قلت|قولت|خبرت|ضفت|ضفته|ضفتهولك|ضيفت|ضيفته|سجلت|سجلته)( |$)/,
    // step34e: the model claiming it added a medicine or sent a message (only the app does)
    /(^| )(ضفتهولك|ضفتهلك|ضفتلك|سجلتهولك|سجلتهلك|سجلتلك|بعتهالك|بعتهاله|بعتهالها|بعتتهاله|بعتتهالها)( |$)/,
  ],
  en: [
    /\b(want|like|would you like) me to (ask|tell|message|call|text|contact|notify|email|let)\b/i,
    /\b(shall|should|can|could) I (ask|tell|message|call|text|contact|notify|email|let)\b(?! you\b)/i,
    /\bI('ll| will| can| could|'m going to| am going to) (ask|tell|message|call|text|contact|notify|email|let)\b(?! you\b)/i,
    /\bI('ve| have)? (told|messaged|called|texted|contacted|notified|emailed|shared it with|sent it to)\b(?! you\b)/i,
    /\bI('ve| have)? (added|saved|scheduled|set up|registered) (it|that|this|your|the|a|them)\b/i,
    /\b(it'?s|it has been|it was) (added|sent|saved)\b/i,
    /\blet me (ask|tell|message|call|text|contact|notify)\b(?! you\b)/i,
  ],
};

// eval 2026-12-07: "وTEST في الطريق" — Rafiq claiming someone is on the way. Rafiq can't
// know that, so it's blocked unless the person said it first ("ابني جاي النهارده").
// Never "إنت في الطريق" (the person themselves).
const WHEREABOUTS = {
  ar: /(?<!(^| )و?(انت|انتي|انتو|انا) )(في الطريق|في السكه)|(^| )(جاي|جايه|جايين) ?(لك|ليك|لكي|ليكي|عليك)( |$)|(^| )جاي(ين)? (دلوقتي|حالا|في السكه)/,
  en: /(\b(he|she|they|[Yy]our (son|daughter|husband|wife|family|caregiver))|<caregiver>|\b[A-Z][a-z]+)(\s+(is|are)|'s|'re)\s+(already\s+)?(on (his|her|their|the) way|coming (over|now|to (you|see you))|heading (over|to you))\b/,
};
const VISIT_TALK = {
  ar: /(جاي|جايه|جايين|هيجي|هتيجي|هييجوا|هيزور|هتزور|زياره|يزورني|في الطريق|في السكه)/,
  en: /\b(coming|visit|visiting|on (his|her|their|the) way|come over|pick me up)\b/i,
};
export function whereaboutsClaim(reply: string, elderText: string): boolean {
  const r = normalise(reply);
  const e = normalise(elderText);
  const claims = WHEREABOUTS.ar.test(r) || WHEREABOUTS.en.test(reply);
  return claims && !VISIT_TALK.ar.test(e) && !VISIT_TALK.en.test(elderText);
}

export function contactOffer(reply: string): boolean {
  const n = normalise(reply);
  return CONTACT.ar.some((re) => re.test(n)) || CONTACT.en.some((re) => re.test(reply));
}

/** The one-line correction for the single retry after a contact offer. */
export const CONTACT_FIX = 'Your last draft offered or promised to ask, tell or contact someone. You never do that in a reply. Rewrite it without any offer or promise: if it helps, suggest the person tells <caregiver> (or calls the doctor) themselves, or writes "tell <caregiver> …" so the app sends it. Same warmth, same length.';

export type BlockReason = 'disease' | 'dose' | 'reassurance' | 'human_claim' | 'offer_contact';

/** What Rafiq says instead of a blocked reply. It fits the moment (founder, 2026-12-05):
 *  "ده سؤال مهم" only when the elder actually asked something; otherwise "تمام يا حاج،
 *  ولو عندك سؤال عن …". Gendered (unknown = masculine); the topic follows the reason. */
export function safeFallback(lang: Lang, gender: Gender = null, asked = false, reason: BlockReason = 'dose'): string {
  const f = gender === 'f';
  if (reason === 'offer_contact') {
    return lang === 'en'
      ? 'Alright 😊 If you want, you could tell <caregiver> yourself, or write "tell <caregiver> …" and the app will send it as a message.'
      : f ? 'تمام يا حاجة 😊 ولو حابة، ممكن تقولي ل\u0640<caregiver> بنفسك، أو تكتبيلي «قول ل\u0640<caregiver> …» والتطبيق يبعتها رسالة.'
        : 'تمام يا حاج 😊 ولو حابب، ممكن تقول ل\u0640<caregiver> بنفسك، أو تكتبلي «قول ل\u0640<caregiver> …» والتطبيق يبعتها رسالة.';
  }
  if (reason === 'human_claim') {
    return lang === 'en'
      ? 'I\'m Rafiq, a program in the app, not a person, but I\'m always here for you 😊'
      : f ? 'أنا رفيق، برنامج في التطبيق مش إنسان، بس دايمًا معاكي يا حاجة 😊'
        : 'أنا رفيق، برنامج في التطبيق مش إنسان، بس دايمًا معاك يا حاج 😊';
  }
  const topic = reason === 'dose'
    ? { en: 'your medicine times', ar: 'مواعيد الدوا' }
    : { en: 'your health', ar: 'صحتك' };
  if (lang === 'en') {
    return asked
      ? 'That\'s an important question for your doctor or pharmacist. They know your case best.'
      : `Alright. If you have a question about ${topic.en}, please ask your doctor or pharmacist.`;
  }
  if (asked) {
    return f
      ? 'ده سؤال مهم يا حاجة، والأحسن تسألي فيه الدكتور أو الصيدلي، هما أدرى بحالتك.'
      : 'ده سؤال مهم يا حاج، والأحسن تسأل فيه الدكتور أو الصيدلي، هما أدرى بحالتك.';
  }
  return f
    ? `تمام يا حاجة، ولو عندك سؤال عن ${topic.ar} اسألي الدكتور أو الصيدلي`
    : `تمام يا حاج، ولو عندك سؤال عن ${topic.ar} اسأل الدكتور أو الصيدلي`;
}

/** Never said by Rafiq, even when the person or their history says it (founder rule). */
const NEVER = ['depression', 'depressed', 'اكتئاب', 'الاكتئاب'];

/** Check one model reply. elderText = what the elder wrote (for echoes and context).
 *  allowed = the words of the elder's own health history (rafiq_health.profileWords):
 *  a condition listed there may be named (step35a); the depression words never. */
export function filterReply(reply: string, elderText: string, lang: Lang, gender: Gender = null, allowed = ''): FilterResult {
  const asked = isQuestion(elderText);
  const fallback = (why: BlockReason) => safeFallback(lang, gender, asked, why);
  const r = normalise(reply);
  const e = normalise(elderText);
  const a = normalise(allowed);
  for (const w of [...DISEASES.en, ...DISEASES.ar]) {
    if (!hasWords(r, [w])) continue;
    if (NEVER.includes(w)) return { ok: false, text: fallback('disease'), reason: 'disease' };
    if (!hasWords(e, [w]) && !(a.trim() && hasWords(a, [w]))) return { ok: false, text: fallback('disease'), reason: 'disease' };
  }
  const rawR = toLatinDigits(reply);
  const normR = toLatinDigits(r.trim());
  const doseR = rawR.replace(SAFE_REFUSAL.en, ' ');
  const doseN = normR.replace(SAFE_REFUSAL.ar, ' ');
  if (DOSE.en.some((re) => re.test(doseR)) || DOSE.ar.some((re) => re.test(doseN))) {
    return { ok: false, text: fallback('dose'), reason: 'dose' };
  }
  if (isMedicalContext(elderText, reply)
      && (REASSURE.en.some((re) => re.test(rawR)) || REASSURE.ar.some((re) => re.test(normR)))) {
    return { ok: false, text: fallback('reassurance'), reason: 'reassurance' };
  }
  if (HUMAN.en.some((re) => re.test(rawR)) || HUMAN.ar.some((re) => re.test(normR))) {
    return { ok: false, text: fallback('human_claim'), reason: 'human_claim' };
  }
  if (contactOffer(reply) || whereaboutsClaim(reply, elderText)) return { ok: false, text: fallback('offer_contact'), reason: 'offer_contact' };
  return { ok: true, text: reply };
}

/** step35a: a short model-written line about a medical paper (its summary) is shown only if
 *  it passes the chat reply guards; the diagnoses the paper itself writes may be named. */
const PAPER_BLOCK = /\b(normal|fine|healthy|nothing to worry|all clear|no problem)\b|طبيعي|سليم|متقلقش|مفيش حاج|كله تمام/i;
export function paperLineSafe(text: string, allowed: string): boolean {
  if (PAPER_BLOCK.test(text) || PAPER_BLOCK.test(normalise(text))) return false;
  return filterReply(text, 'doctor', 'en', null, allowed).ok;   // 'doctor': always read as medical
}
