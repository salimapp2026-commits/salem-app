// Rafiq does things (step34e, founder 2026-12-07). Used by rafiq-chat (the elder) and
// rafiq-family-chat (a caregiver). Three actions, each with a draft kept between turns in
// rafiq_actions (server only) and a yes/no before anything happens:
//
//   add_medicine    elder: "ضيف دوا كونكور" → Rafiq asks what is missing (name, the dose as
//                   the doctor wrote it, clock times), reads it back, and on "yes" calls
//                   add_medicine with the ELDER's own sign-in. The primary caretaker gets
//                   a push. Rafiq never suggests, corrects or judges a dose.
//   message_member  elder: "قول لحنين إنها وحشتني" → Rafiq shows the exact words and, on
//                   "yes", sends them as the elder's own in-app message (+ "via Rafiq").
//   message_elder   caregiver: "فكّره ياخد الدوا" → on "yes", the words appear in the
//                   elder's Rafiq chat as "<caregiver> says: …" and the elder gets a push.
//
// The model only READS the message (JSON mode, small call) to fill the draft; every reply
// in this flow is a fixed template below, so nothing here passes the chat filters.
// Names never reach the model: circle members are <c1>, <c2> … (filled in after).
import { normalise, type Gender, type Lang } from './crisis.ts';

export type ActionKind = 'add_medicine' | 'message_member' | 'message_elder' | 'add_condition' | 'add_meals' | 'share_meals';
export type Asked = 'name' | 'dose' | 'times' | 'to' | 'message' | 'confirm';
export type Draft = {
  name?: string | null;
  dose?: string | null;
  times?: string[] | null;
  to?: string | null;        // a member's user id (message_member)
  message?: string | null;
  asked?: Asked;
  lang?: 'ar' | 'en';
  // add_condition (step35a): a diagnosis read from a paper, added to the history on Yes.
  condition?: string | null;  // a key from the fixed list, or the words themselves
  label?: string | null;      // what the read-back shows
  family?: boolean;           // a caregiver adds it to the elder's history         // the read-back's language: a bare yes/no is answered in it
  // add_meals (step35c): the meals of a food plan, made reminders on Yes.
  meals?: { date: string; slot: 'breakfast' | 'lunch' | 'dinner'; title: string }[] | null;
  days?: number | null;       // how many days the meals cover (the read-back)
  // share_meals (step37a): "may I tell your family what you ate?". The elder's message it was about.
  source?: string | null;
};
export type Contact = { user_id: string; name: string; relation: string };

export const DRAFT_MINUTES = 30;
/** A TYPED yes counts only this soon after the read-back, and only if the read-back is
 *  still Rafiq's latest message ("تمام" to a later check-in is not a yes). The Yes
 *  button carries the draft's id and always counts. */
export const CONFIRM_MINUTES = 10;
export const RELAYS_PER_DAY = 10;
export const MEDS_PER_DAY = 10;

// ── Triggers (cheap, before any model call) ───────────────────────────────────

const MED_WORDS_AR = '(دوا|دواء|ادويه|علاج|حبايه|حباية|حبوب|برشام|قرص|اقراص|كبسول|كبسوله|شراب|حقن|حقنه|انسولين|نقط)';
const MED_ADD = {
  en: [
    /\b(add|put|register|enter|save|include|record)\b[^.?!]{0,40}\b(medicines?|medications?|meds|pills?|tablets?|drugs?|capsules?|syrup|injections?|insulin|drops)\b/i,
    /\b(new|another) (medicine|medication|pill|tablet|drug)\b/i,
    /\b(doctor|dr\.?) (gave|prescribed|put) me\b/i,
  ],
  ar: [
    // "ضيف / أضيف / تضيفلي / عايز أسجّل / ممكن تحطلي … دوا"
    new RegExp(` \\S{0,2}(ضيف|زود|سجل|حط|كتب|نزل|دخل)\\S*( \\S+){0,4} ${MED_WORDS_AR}`),
    new RegExp(` ${MED_WORDS_AR} جديد`),
    / الدكتور (كتبلي|ادالي|اداني|وصفلي|كتب لي) /,
  ],
};
export function asksAddMedicine(text: string): boolean {
  const n = normalise(text);
  return MED_ADD.en.some((re) => re.test(text)) || MED_ADD.ar.some((re) => re.test(n));
}

const RELATION = {
  en: /\b(my )?(son|daughter|wife|husband|kids|children|family|grandson|granddaughter|brother|sister|nephew|niece|doctor)\b/i,
  ar: / (ل|لل)?(ابني|ابنى|بنتي|مراتي|جوزي|ولادي|عيالي|العيله|عيله|اهلي|حفيدي|حفيدتي|اخويا|اختي|الدكتور|الدكتوره|دكتور|دكتوري) /,
};
const TELL_ELDER = {
  en: /\b(tell|ask|remind|message|text|let)\b/i,
  ar: / (قول|قولي|قولو|قوله|قولها|قولهم|بلغ|بلغي|بلغه|بلغها|بلغهم|ابعت|ابعتي|ابعتله|ابعتلها|ابعتلهم|وصل|وصلي|سلملي|سلميلي|خلي) /,
};
/** "قول لحنين" / "ممكن تبعت رسالة لبنتي" / "سلملي على حنين": a telling verb (any prefix)
 *  then a word starting with ل (or على) — the reader and the name chips work out who. A
 *  name typed differently from the profile ("حنين" vs "Haneen") still gets here. */
const TELL_TO_AR = / \S{0,2}(قول|بعت|بلغ|وصل|سلم)\S*( \S+){0,2} (ل\S+|علي \S+)/;   // normalise() writes على as علي
/** Elder: "tell <someone in my circle> …". Needs a member's name or a relation word, so
 *  "tell me about my pills" doesn't count. */
export function asksMessageMember(text: string, contacts: Contact[]): boolean {
  const n = normalise(text);
  if (TELL_TO_AR.test(n)) return true;
  const verb = TELL_ELDER.en.test(text) || TELL_ELDER.ar.test(n);
  if (!verb) return false;
  if (RELATION.en.test(text) || RELATION.ar.test(n)) return true;
  return contacts.some((c) => c.name.length > 1 && n.includes(normalise(c.name).trim()));
}

const TELL_FAMILY = {
  en: /\b(tell|remind|ask|message|text|let|send) (him|her|dad|mom|mum|father|mother|grandpa|grandma|my (dad|mom|mum|father|mother|grandpa|grandma|grandfather|grandmother))\b/i,
  ar: [
    // "him" is typed ه or و ("قوله" / "قولو", "ابعتله" / "ابعتلو", "اسأله" / "اسالو"), joined or
    // apart ("ابعت له" / "ابعت لو"), with or without ت ("ممكن تقوله"). Live, 2026-12-13.
    / (قول|فكر|بلغ|اسال|تقول|تفكر|تبلغ|تسال)(ي|ي?ل)?(ه|و|ها) /,
    / (ابعت|ابعتي|تبعت|تبعتي)(له|لو|لها) /,
    / (قول|ابعت|ابعتي|تبعت|تقول) (له|لو|لها) /,
    / (سلملي|سلميلي) علي(ه|ها|و)? | (خليه|خليها) /,
    / (قول|قولي|فكر|فكري|بلغ|بلغي|اسال|اسالي|ابعت|ابعتي|تقول|تبلغ|تبعت|تسال) (ل|لل)?(بابا|ماما|جدو|تيتا|ابويا|امي|والدي|والدتي|حج|حاج|الحج|الحاج|الحجه|الحاجه) /,
    / (قول|قولي|بلغ|بلغي|ابعت|ابعتي|تقول|تبلغ|تبعت) (لل(حجه|حاجه)|ل(?!يه |يا |ينا |حد |ما |كن |سه )[^ ]{2,}) /,   // "قول لاحمد …" for a profile named "Ahmed"
    / (اسال|اسالي|تسال) (?!عن |علي |سوال |ايه |ازاي |لو |هو |هي )[^ ]{3,} /,                                  // "اسأل احمد كل ولا لأ"
  ],
};
/** Caregiver: "remind him to …" / "قوله إني جاي". Wide on purpose: the reader (JSON) decides
 *  whether it is a message for the elder, and nothing is sent without a yes. */
export function asksMessageElder(text: string, elderFirst: string): boolean {
  const n = normalise(text);
  if (TELL_FAMILY.en.test(text) || TELL_FAMILY.ar.some((re) => re.test(n))) return true;
  if (!elderFirst || elderFirst.length < 2) return false;
  const name = normalise(elderFirst).trim();
  return (/\b(tell|remind|message|text|ask|send)\b/i.test(text) || / (قول|قولي|فكر|فكري|بلغ|بلغي|ابعت|ابعتي) /.test(n)) && n.includes(` ${name} `);
}

// ── Yes / no ─────────────────────────────────────────────────────────────────

const YES = {
  en: /^\s*(yes|yeah|yep|yup|ok|okay|sure|of course|please|go ahead|do it|send( it)?|add( it)?|confirm(ed)?|correct|right|that'?s right)\b/i,
  ar: /^ (ايوه|ايوا|ايوة|اه|نعم|تمام|ماشي|اوك|اوكي|موافق|موافقه|ابعت|ابعتها|ابعته|ابعتي|ضيف|ضيفه|ضيفها|ضيفي|اكيد|طيب|صح|مظبوط|يلا|بالظبط|اه يا ريت|ياريت) /,
};
const NO = {
  en: /^\s*(no|nope|nah|cancel|stop|don'?t|never ?mind|not now|forget it)\b/i,
  ar: /^ (لا|لأ|لاء|بلاش|الغي|الغيه|الغيها|الغى|مش عايز|مش عاوز|مش عايزه|مش عاوزه|سيبك|سيبها|مش دلوقتي|انسى|انسي) /,
};
/** A short yes / no (a "no, make it 10 o'clock" is a change, not a no: 'other'). */
export function yesNo(text: string): 'yes' | 'no' | 'other' {
  const n = normalise(text);
  const words = n.trim().split(' ').filter(Boolean).length;
  // "yes but at 10" / "ايوه بس خليها ١٠" is a change, never a yes.
  if (words > 4 || /[0-9٠-٩]/.test(text) || /\b(but|except|change|instead)\b/i.test(text) || / (بس|لكن|غير|بدل|خليها|خليه|غير) /.test(n)) return 'other';
  if (YES.en.test(text) || YES.ar.test(n)) return 'yes';
  if (NO.en.test(text) || NO.ar.test(n)) return 'no';
  return 'other';
}

// ── Names ↔ placeholders ─────────────────────────────────────────────────────

/** Circle members' first names → <c1>, <c2> …; the elder's own name → <name>. */
export function maskContacts(text: string, contacts: Contact[], elderFirst = ''): string {
  let out = text;
  contacts.forEach((c, i) => {
    if (c.name.trim().length > 1) out = out.split(c.name.trim()).join(`<c${i + 1}>`);
  });
  if (elderFirst.trim().length > 1) out = out.split(elderFirst.trim()).join('<name>');
  return out;
}
export function unmaskContacts(text: string, contacts: Contact[], elderFirst = ''): string {
  return text.replace(/<\s*c(\d+)\s*>/gi, (_, n) => contacts[Number(n) - 1]?.name ?? '')
    .replace(/<\s*name\s*>/gi, elderFirst);
}

// ── Extraction (JSON mode) ───────────────────────────────────────────────────

export const ELDER_ACTION_PROMPT = `You read the LATEST message from an older person to their companion app, and the DRAFT so far (may be empty).
Return ONLY JSON: {"intent":"add_medicine"|"message_member"|"none","name":string|null,"dose":string|null,"times":["HH:MM"]|null,"to":"<c1>"|"<c2>"|...|null,"message":string|null}
add_medicine = they ask the app to ADD / save a medicine they take (not a question about a medicine already in the app).
  name: the medicine's name only, as written. dose: the amount each time EXACTLY as they said it ("1 pill", "5 mg", "نص حباية");
  never invent, round or correct a dose; null if they didn't say it. times: 24-hour clock times per day, only from what they said
  ("9 in the morning"→"09:00", "9 at night"/"9 بالليل"→"21:00", "الضهر"/"noon"→"12:00"); null for anything without a clock time
  ("after breakfast", "twice a day").
message_member = they ask the app to pass a message to someone. to: the placeholder of that person from PEOPLE, null if unclear.
  message: the words to send, from them to that person, in their language, short, same meaning, nothing added.
If the DRAFT has an intent, the latest message usually continues it (an answer to Rafiq's question): give the fields it adds or
changes and null for the rest. "none" when the message is about something else.`;

export const FAMILY_ACTION_PROMPT = `A family member writes to the app about the older person they care for (<name>). Read the LATEST message
and the DRAFT so far (may be empty). Return ONLY JSON: {"intent":"message_elder"|"none","message":string|null}
message_elder = they ask the app to tell / remind / ask / send something to <name>. message: the words for <name>, written TO <name>
(second person), in the family member's language, short, same meaning, nothing added ("remind him to take his medicine" →
"Don't forget your medicine 💊"; "ابعتلو اهلا" → "أهلا"; "اسالو كل ولا لا" → "كلت ولا لسه؟"). People type "him" as ه or و, joined or apart
(قوله = قولو, ابعتله = ابعتلو = ابعت لو, اسأله = اسالو). Egyptian كل / كال / أكل after "he" or "ask him" means ATE, not "all":
"اسالو لو كل حاجة" → "كلت حاجة؟"; "طيب هوا كل؟ اسالو كده" → "كلت ولا لسه؟" (never "كل حاجة تمام؟" or "عامل إيه؟"). When the message holds
a question and "ask him that", the message for <name> is that question. They may call <name> الحج, بابا, ماما or by a name in Arabic letters. A message
for anyone else (a doctor, a sister, the family member themselves) is "none", and so is a question for the app. If the DRAFT has an intent, the latest message may change the words. "none" otherwise.`;

export type Extracted = {
  intent: ActionKind | 'none';
  name: string | null; dose: string | null; times: string[] | null; to: string | null; message: string | null;
};

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s && s.toLowerCase() !== 'null' ? s.slice(0, max) : null;
};
export function normTimes(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.map((t) => {
    const m = typeof t === 'string' ? HHMM.exec(t.trim()) : null;
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
  }).filter((t): t is string => !!t))].sort();
  return out.length ? out.slice(0, 6) : null;
}
export function parseAction(raw: string, kinds: ActionKind[]): Extracted {
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()) as Record<string, unknown>; } catch { /* none */ }
  const intent = kinds.includes(j.intent as ActionKind) ? j.intent as ActionKind : 'none';
  const to = typeof j.to === 'string' && /^<\s*c\d+\s*>$/i.test(j.to.trim()) ? j.to.replace(/\s/g, '').toLowerCase() : null;
  return {
    intent,
    name: clean(j.name, 60),
    dose: clean(j.dose, 60),
    times: normTimes(j.times),
    to,
    message: clean(j.message, 400),
  };
}

/** The latest message + the draft → what the model reads (names already masked). */
export function actionMessages(prompt: string, text: string, draft: { kind: ActionKind; d: Draft } | null, people: string[], now: string) {
  const d = draft ? { intent: draft.kind, name: draft.d.name ?? null, dose: draft.d.dose ?? null, times: draft.d.times ?? null, message: draft.d.message ?? null, rafiq_asked: draft.d.asked ?? null } : {};
  return [
    { role: 'system' as const, content: prompt },
    { role: 'user' as const, content: `Cairo time: ${now}\nPEOPLE: ${people.join(', ') || '(none)'}\nDRAFT: ${JSON.stringify(d)}\nLATEST: ${text}` },
  ];
}

/** Draft + extraction → the new draft (only what the message adds or changes). */
export function merge(d: Draft, e: Extracted, contacts: Contact[]): Draft {
  const out: Draft = { ...d };
  if (e.name) out.name = e.name;
  if (e.dose) out.dose = e.dose;
  if (e.times) out.times = e.times;
  if (e.message) out.message = e.message;
  if (e.to) {
    const c = contacts[Number(e.to.replace(/\D/g, '')) - 1];
    if (c) out.to = c.user_id;
  }
  return out;
}

/** Elder: someone named by a tap on a name chip, or the only person who isn't a doctor. */
export function pickContact(text: string, contacts: Contact[]): Contact | null {
  const n = normalise(text);
  const named = contacts.filter((c) => c.name.length > 1 && n.includes(normalise(c.name).trim()));
  if (named.length === 1) return named[0];
  return null;
}
export function onlyFamily(contacts: Contact[]): Contact | null {
  const fam = contacts.filter((c) => c.relation !== 'doctor');
  return fam.length === 1 ? fam[0] : null;
}

/** What is still missing, in the order Rafiq asks. */
export function nextAsk(kind: ActionKind, d: Draft): Asked {
  if (kind === 'add_condition' || kind === 'add_meals' || kind === 'share_meals') return 'confirm';
  if (kind === 'add_medicine') return !d.name ? 'name' : !d.dose ? 'dose' : !d.times?.length ? 'times' : 'confirm';
  if (kind === 'message_member') return !d.to ? 'to' : !d.message ? 'message' : 'confirm';
  return !d.message ? 'message' : 'confirm';
}

// ── Templates ────────────────────────────────────────────────────────────────

const g2 = (g: Gender, m: string, f: string) => (g === 'f' ? f : m);

/** "09:00" → "9:00 الصبح" / "9:00 in the morning". */
export function sayTime(t: string, lang: Lang): string {
  const [h, m] = t.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const hm = `${h12}:${String(m).padStart(2, '0')}`;
  if (lang === 'en') return `${hm} ${h < 12 ? 'in the morning' : h < 17 ? 'in the afternoon' : h < 21 ? 'in the evening' : 'at night'}`;
  return `${hm} ${h < 12 ? 'الصبح' : h < 15 ? 'الضهر' : h < 18 ? 'العصر' : h < 20 ? 'المغرب' : 'بالليل'}`;
}
const andList = (xs: string[], lang: Lang) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(lang === 'en' ? ', ' : '، ')}${lang === 'en' ? ' and ' : ' و'}${xs[xs.length - 1]}`;

export type ActionReply = { text: string; confirm?: boolean; choices?: string[] };

export function askText(kind: ActionKind, d: Draft, lang: Lang, g: Gender, contacts: Contact[], elderFirst = ''): ActionReply {
  const a = nextAsk(kind, d);
  const en = lang === 'en';
  if (kind === 'add_meals') return { confirm: true, text: mealsAsk(d, lang, g, elderFirst) };
  if (kind === 'add_condition') {
    return {
      confirm: true,
      text: d.family
        ? (en ? `Shall I add “${d.label}” to ${elderFirst}'s health history?` : `أضيف «${d.label}» للتاريخ الصحي بتاع ${elderFirst}؟`)
        : (en ? `Shall I add “${d.label}” to your health history?` : g2(g, `أضيف «${d.label}» لتاريخك الصحي يا حاج؟`, `أضيف «${d.label}» لتاريخك الصحي يا حاجة؟`)),
    };
  }
  const to = contacts.find((c) => c.user_id === d.to)?.name ?? '';
  if (kind === 'add_medicine') {
    if (a === 'name') return { text: en ? 'Sure 😊 What is the medicine called? Write it as it is on the box.' : g2(g, 'حاضر يا حاج 😊 اسم الدوا إيه؟ اكتبه زي ما هو على العلبة.', 'حاضر يا حاجة 😊 اسم الدوا إيه؟ اكتبيه زي ما هو على العلبة.') };
    if (a === 'dose') return { text: en ? `How much ${d.name} do you take each time, as your doctor wrote it? (for example: 1 pill, 5 mg)` : g2(g, `بتاخد قد إيه من ${d.name} كل مرة، زي ما الدكتور كتب؟ (مثلًا: حباية واحدة، ٥ مجم)`, `بتاخدي قد إيه من ${d.name} كل مرة، زي ما الدكتور كتب؟ (مثلًا: حباية واحدة، ٥ مجم)`) };
    if (a === 'times') return { text: en ? `What time do you take it? Tell me the hours, for example 9 in the morning and 9 at night.` : g2(g, 'بتاخده الساعة كام؟ قولّي المواعيد بالساعة، مثلًا ٩ الصبح و٩ بالليل.', 'بتاخديه الساعة كام؟ قوليلي المواعيد بالساعة، مثلًا ٩ الصبح و٩ بالليل.') };
    const times = andList((d.times ?? []).map((t) => sayTime(t, lang)), lang);
    return {
      confirm: true,
      text: en ? `I'll add ${d.name} — ${d.dose} — every day at ${times}, and tell your caregiver. Is that right?`
        : g2(g, `هضيف ${d.name} — ${d.dose} — كل يوم الساعة ${times}، وهبلّغ اللي بيرعاك. مظبوط كده؟`, `هضيف ${d.name} — ${d.dose} — كل يوم الساعة ${times}، وهبلّغ اللي بيرعاكي. مظبوط كده؟`),
    };
  }
  if (kind === 'message_member') {
    if (a === 'to') {
      const names = contacts.map((c) => c.name).filter(Boolean);
      return { text: en ? 'Who should I send it to?' : g2(g, 'أبعتها لمين يا حاج؟', 'أبعتها لمين يا حاجة؟'), choices: names.slice(0, 6) };
    }
    if (a === 'message') return { text: en ? `What should I tell ${to}?` : g2(g, `أقول ل${to} إيه؟`, `أقول ل${to} إيه؟`) };
    return { confirm: true, text: en ? `I'll send ${to} this message from you:\n“${d.message}”\nSend it?` : g2(g, `هبعت ل${to} الرسالة دي منك:\n«${d.message}»\nأبعتها؟`, `هبعت ل${to} الرسالة دي منك:\n«${d.message}»\nأبعتها؟`) };
  }
  // message_elder (caregiver)
  if (a === 'message') return { text: en ? `What should I tell ${elderFirst}?` : `أقول ل${elderFirst} إيه؟` };
  return { confirm: true, text: en ? `I'll tell ${elderFirst} in Rafiq:\n“${d.message}”\nSend it?` : `هقول ل${elderFirst} في رفيق:\n«${d.message}»\nأبعتها؟` };
}

/** "Put these meals as reminders?" after a plan (the times are fixed: 9, 2 and 8). */
export function mealsAsk(d: Draft, lang: Lang, g: Gender, elderFirst = ''): string {
  const n = d.days ?? 1;
  const en = lang === 'en';
  if (d.family) {
    return en ? `Shall I put these meals as reminders on ${elderFirst}'s phone (${n === 1 ? 'one day' : `${n} days`}, at 9 am, 2 pm and 8 pm)? Each one has a button to ask me for the recipe.`
      : `أحط الوجبات دي تذكيرات على موبايل ${elderFirst} (${n === 1 ? 'يوم واحد' : `${n} يوم`}، الساعة ٩ الصبح و٢ الضهر و٨ بالليل)؟ وفي كل تذكير زرار يسأل رفيق عن الطريقة.`;
  }
  return en ? `Shall I put these meals as reminders on your phone (${n === 1 ? 'one day' : `${n} days`}, at 9 am, 2 pm and 8 pm)? Each one has a button to ask me for the recipe.`
    : g2(g, `أحط الوجبات دي تذكيرات على موبايلك يا حاج (${n === 1 ? 'يوم واحد' : `${n} يوم`}، الساعة ٩ الصبح و٢ الضهر و٨ بالليل)؟ وفي كل تذكير زرار تسألني فيه عن الطريقة.`,
      `أحط الوجبات دي تذكيرات على موبايلك يا حاجة (${n === 1 ? 'يوم واحد' : `${n} يوم`}، الساعة ٩ الصبح و٢ الضهر و٨ بالليل)؟ وفي كل تذكير زرار تسأليني فيه عن الطريقة.`);
}

export function doneText(kind: ActionKind, d: Draft, lang: Lang, g: Gender, toName: string, notified: boolean): string {
  const en = lang === 'en';
  if (kind === 'add_meals') {
    const n = d.meals?.length ?? 0;
    return en ? `Done ✓ ${n} meal reminders are set. With each one, press “Ask Rafiq for the recipe” and I'll tell you how to make it 🍽️`
      : `تمام ✓ اتحطوا ${n} تذكير للأكل. مع كل تذكير دوس «اسأل رفيق عن الطريقة» وأنا أقولك تعمله إزاي 🍽️`;
  }
  if (kind === 'add_condition') {
    return en ? `Done ✓ “${d.label}” is in the health history now. You can change it any time in Settings → Health history.`
      : `تمام ✓ «${d.label}» بقى في التاريخ الصحي. ممكن تعدّله في أي وقت من الإعدادات ← التاريخ الصحي.`;
  }
  if (kind === 'add_medicine') {
    const told = notified ? (en ? ' and I told your caregiver' : '، وبلّغت اللي بيرعاك') : '';
    return en ? `Done ✓ ${d.name} is in your medicines now. I'll remind you on time${told}.`
      : g2(g, `تمام ✓ ${d.name} بقى في أدويتك. هفكّرك في مواعيده${told}.`, `تمام ✓ ${d.name} بقى في أدويتك. هفكّرك في مواعيده${told.replace('بيرعاك', 'بيرعاكي')}.`);
  }
  if (kind === 'message_member') return en ? `Sent ✓ ${toName} will see it in Messages.` : `اتبعتت ✓ ${toName} هيشوفها في الرسايل.`;
  // A question: the elder's answer stays in the elder's own (private) chat, so say it plainly.
  const asks = /[?؟]/.test(d.message ?? '');
  // "Did you eat?" (step37a): if the elder answers Rafiq and shares it, the family can ask Rafiq.
  if (asks && (/ [وف]?(كلت|كلتي|اكلت|اكلتي|فطرت|فطرتي|اتغديت|اتغديتي|اتعشيت|اتعشيتي) /.test(normalise(d.message ?? '')) || /\b(eat|eaten|breakfast|lunch|dinner)\b/i.test(d.message ?? ''))) {
    return en ? `Sent ✓ ${toName} will see it in Rafiq. Ask me again in a little while: if ${toName} answered and lets me share it, I'll tell you.`
      : `اتبعتت ✓ ${toName} هيشوفها في رفيق. اسألني تاني كمان شوية: لو جه رد ومسموحلي أقوله، هقولك.`;
  }
  return en ? `Sent ✓ ${toName} will see it in Rafiq.${asks ? ' The answer won\'t show here: it can come to you in Messages, or just call.' : ''}`
    : `اتبعتت ✓ ${toName} هيشوفها في رفيق.${asks ? ' الرد مش هيظهر هنا: ممكن يوصلك في الرسايل، أو اتصل على طول.' : ''}`;
}
export function cancelText(lang: Lang, g: Gender): string {
  return lang === 'en' ? 'Alright, I didn\'t do anything 😊' : g2(g, 'ماشي يا حاج، معملتش حاجة 😊', 'ماشي يا حاجة، معملتش حاجة 😊');
}
export function failText(kind: ActionKind, lang: Lang): string {
  if (kind === 'add_meals') return lang === 'en' ? 'I couldn\'t set the meal reminders right now 😕 Please try again later.' : 'معرفتش أحط تذكيرات الأكل دلوقتي 😕 جرّب تاني كمان شوية.';
  if (kind === 'add_condition') return lang === 'en' ? 'I couldn\'t add it right now 😕 You can add it from Settings → Health history.' : 'معرفتش أضيفه دلوقتي 😕 ممكن تضيفه من الإعدادات ← التاريخ الصحي.';
  if (kind === 'add_medicine') return lang === 'en' ? 'I couldn\'t add it right now 😕 Please try again later, or add it from the Medicines screen.' : 'معرفتش أضيفه دلوقتي 😕 جرّب تاني كمان شوية، أو ضيفه من شاشة الأدوية.';
  return lang === 'en' ? 'I couldn\'t send it right now 😕 Please try again later.' : 'معرفتش أبعتها دلوقتي 😕 جرّب تاني كمان شوية.';
}
export function limitText(lang: Lang): string {
  return lang === 'en' ? 'That\'s a lot for today 😊 Let\'s do the rest tomorrow.' : 'كفاية كده النهارده 😊 نكمل الباقي بكرة.';
}

/** The relay as it appears in the elder's Rafiq chat. */
export function relayText(from: string, message: string, lang: Lang): string {
  return lang === 'en' ? `💬 ${from} says: ${message}` : `💬 ${from} بيقولك: ${message}`;
}
/** Suffix on an in-app message the elder sent through Rafiq. */
export const VIA_RAFIQ = { en: '— sent via Rafiq', ar: '— عن طريق رفيق' };

/** Push texts (generic: the family can read the push log). */
export function medicinePush(elder: string, med: string, dose: string, times: string[]) {
  const t = times.join(', ');
  return {
    en: { title: '💊 New medicine', body: `${elder} added ${med} (${dose}) at ${t} through Rafiq.` },
    ar: { title: '💊 دوا جديد', body: `${elder} ضاف ${med} (${dose}) الساعة ${t} عن طريق رفيق.` },
  };
}
export function messagePush(from: string) {
  return { en: { title: 'New message', body: `${from} sent you a message.` }, ar: { title: 'رسالة جديدة', body: `${from} بعتلك رسالة.` } };
}
export function relayPush(from: string) {
  return { en: { title: 'Rafiq', body: `${from} left you a message in Rafiq.` }, ar: { title: 'رفيق', body: `${from} سابلك رسالة في رفيق.` } };
}

/** The model's history without Rafiq's action turns (step34e): the fixed read-backs and
 *  "Done ✓" replies (provider 'action'), the person's answers to them, and a caregiver's
 *  relayed words (kind 'relay'). Otherwise the model could take "Sent ✓" as something it
 *  did and say it again. Rows oldest first. */
/** Oldest first. A question and its reply saved in one statement share created_at, and
 *  Postgres returns ties in any order: then the model saw its own answer BEFORE the
 *  question and re-answered it next turn (live, 2026-12-07). Ties: the person first. */
export function chronological<T extends { role: string; created_at?: string | null }>(rows: T[]): T[] {
  const at = (m: T) => (m.created_at ? Date.parse(m.created_at) : 0);
  return rows.map((m, i) => ({ m, i })).sort((a, b) =>
    (at(a.m) - at(b.m)) || ((a.m.role === 'rafiq' ? 1 : 0) - (b.m.role === 'rafiq' ? 1 : 0)) || (b.i - a.i)).map((x) => x.m);
}

export function withoutActions<T extends { role: string; provider?: string | null; kind?: string | null }>(rows: T[]): T[] {
  return rows.filter((m, i) => {
    if (m.kind === 'relay' || m.provider === 'action' || m.provider === 'relay') return false;
    const next = rows[i + 1];
    return !(m.role !== 'rafiq' && next && next.role === 'rafiq' && next.provider === 'action');
  });
}
