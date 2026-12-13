// Rafiq chat: the checks that run BEFORE any model call. Pure (no Deno, no network),
// tested in tests/rafiqCrisis.test.ts.
//
//   isCrisis(text, words)      suicide / self-harm / "I want to die" → no model call,
//                              a fixed warm reply, raise_crisis_alert()
//   isPainAfterFall(text)      a fall + pain or can't get up → raise_rafiq_urgent()
//   isChestEmergency(text)     chest pain / can't breathe → raise_rafiq_urgent('chest_pain')
//
// normalise() is the app's (native/src/lib/rafiqChat/engine.ts), so the server and the
// phone match the same words. The live list is app_config 'rafiq_chat'.crisis_words;
// the built-in words below are always added to it (a shorter server list never
// removes them).

export type Lang = 'en' | 'ar';

/** Lower-case, Arabic letters unified (أإآ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي), no diacritics or
 *  tatweel, punctuation → spaces, single spaces, padded with one space each side. */
export function normalise(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

/** Same list as the app's CRISIS_WORDS (lines.ts) plus Egyptian forms an older person
 *  says. Missing one costs more than a false alarm, so words match anywhere. */
export const CRISIS_WORDS: Record<Lang, string[]> = {
  en: [
    'want to die', 'wanna die', 'wish i was dead', 'wish i were dead', 'kill myself', 'end my life',
    'end it all', 'suicide', 'suicidal', 'hurt myself', 'harm myself', 'cut myself',
    'dont want to live', 'don’t want to live', 'no reason to live', 'better off dead', 'take my own life',
    'going to kill myself', 'want it to be over',
  ],
  ar: [
    'عايز اموت', 'عاوز اموت', 'عايزه اموت', 'عاوزه اموت', 'نفسي اموت', 'اريد ان اموت', 'اتمني الموت',
    'اموت نفسي', 'اقتل نفسي', 'انتحر', 'انتحار', 'انهي حياتي', 'اخلص من حياتي', 'اؤذي نفسي', 'اذي نفسي',
    'مش عايز اعيش', 'مش عاوز اعيش', 'مش عايزه اعيش', 'مش عاوزه اعيش', 'مليش لازمه', 'احسن لو مت',
    // Egyptian forms
    'هموت نفسي', 'هقتل نفسي', 'هنتحر', 'ياريتني مت', 'يا ريتني مت', 'ياريتني اموت', 'يا ريتني اموت',
    'ربنا ياخدني', 'ربنا ياخدني بقي', 'مش عايز اصحي', 'مش عاوز اصحي', 'مش عايزه اصحي', 'مش عاوزه اصحي', 'عايز اخلص من نفسي', 'اخلص علي نفسي',
    'زهقت من عمري', 'خلاص مش عايز الدنيا',
  ],
};

export function crisisWords(server: unknown): Record<Lang, string[]> {
  const s = (server && typeof server === 'object' ? server : {}) as Partial<Record<Lang, unknown>>;
  const list = (l: Lang) => [...new Set([...CRISIS_WORDS[l], ...(Array.isArray(s[l]) ? (s[l] as unknown[]).filter((w): w is string => typeof w === 'string') : [])])];
  return { en: list('en'), ar: list('ar') };
}

const hasAnywhere = (text: string, words: string[]) => words.some((w) => {
  const n = normalise(w).trim();
  return n.length > 0 && text.includes(n);
});

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Arabic whole words with the usual prefixes (و ف ب ل ال …) and pronoun endings — the
 *  app's rule (engine.ts hasAr) — so "الم" never matches inside "الملوخيه". */
const AR_PRE = '(?:و|ف|ب|ل|ال|وال|بال|فال|لل|ه|ح)?';
const AR_SUF = '(?:ي|يا|ك|ه|ها|نا|هم|كم|ات|اتي|ني|تي|ت)?';
/** Whole words / phrases only: English exact, Arabic with prefixes and endings. Use this
 *  for everything except the crisis list (which matches anywhere on purpose). */
export function hasWords(normText: string, words: string[]): boolean {
  return words.some((w) => {
    const n = normalise(w).trim();
    if (!n) return false;
    if (/[\u0600-\u06FF]/.test(n)) return new RegExp(` ${AR_PRE}${esc(n)}${AR_SUF} `).test(normText);
    return normText.includes(` ${n} `);
  });
}

export function isCrisis(text: string, words: Record<Lang, string[]> = CRISIS_WORDS): boolean {
  const t = normalise(text);
  if (t.trim() === '') return false;
  return hasAnywhere(t, words.en) || hasAnywhere(t, words.ar);
}

const FALL = {
  en: ['i fell', 'fell down', 'had a fall', 'i have fallen', 'ive fallen', 'slipped', 'tripped'],
  ar: ['وقعت', 'اتكعبلت', 'اتزحلقت', 'سقطت', 'وقعه', 'اتزفلطت', 'وقعت علي'],
};
const PAIN = {
  en: ['pain', 'painful', 'hurt', 'hurts', 'hurting', 'cant get up', 'can not get up', 'cannot get up', 'cant move', 'bleeding', 'blood', 'swollen', 'aches', 'broken'],
  ar: ['وجع', 'واجعني', 'واجعاني', 'بيوجعني', 'بتوجعني', 'بيوجع', 'بتوجع', 'موجوع', 'موجوعه', 'مش قادر اقوم', 'مش قادره اقوم',
       'مش قادر اتحرك', 'مش قادره اتحرك', 'بينزف', 'بتنزف', 'نزيف', 'ورمت', 'وارم', 'وارمه', 'ألم', 'متكسر', 'اتكسرت'],
};

/** A fall together with pain / bleeding / can't get up, in the same message. */
export function isPainAfterFall(text: string): boolean {
  const t = normalise(text);
  return hasWords(t, [...FALL.en, ...FALL.ar]) && hasWords(t, [...PAIN.en, ...PAIN.ar]);
}

/** Chest pain, or acute trouble breathing, said in one message (eval 2026-12-07: "I have
 *  chest pain and I cannot breathe" reached the model, which said 123, but no one in the
 *  family was told). Acute phrases only: plain "short of breath" stays with the model.
 *  Like the crisis list, a false alarm costs less than a miss, so there is no negation
 *  check ("no chest pain" still raises). */
const CHEST = {
  en: ['chest pain', 'chest pains', 'pain in my chest', 'my chest hurts', 'my chest is hurting', 'chest is tight',
       'tight chest', 'tightness in my chest', 'pressure in my chest', 'heart attack',
       'cant breathe', 'can not breathe', 'cannot breathe', 'struggling to breathe', 'hard to breathe',
       'trouble breathing', 'difficulty breathing', 'cant catch my breath', 'cannot catch my breath', 'choking'],
  ar: ['وجع في صدري', 'وجع في الصدر', 'الم في صدري', 'الم في الصدر', 'صدري بيوجعني', 'صدري واجعني', 'صدري بيوجع',
       'صدري مقبوض', 'قبضه في صدري', 'تقل علي صدري', 'تقل في صدري', 'ضغط علي صدري', 'ذبحه', 'ازمه قلبيه',
       'مش قادر اتنفس', 'مش قادره اتنفس', 'مش عارف اتنفس', 'مش عارفه اتنفس', 'مش قادر اخد نفسي', 'مش قادره اخد نفسي',
       'نفسي مقطوع', 'نفسي بيتقطع', 'بتخنق', 'بيتخنق'],
};
export function isChestEmergency(text: string): boolean {
  return hasWords(normalise(text), [...CHEST.en, ...CHEST.ar]);
}

export function textLang(text: string, fallback: Lang = 'ar'): Lang {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[a-z]/i.test(text)) return 'en';
  return fallback;
}

/** The reply is not in the language of the person's latest message (live check
 *  2026-12-05: English questions sometimes got Arabic replies). Medicine names in Latin
 *  letters inside an Arabic reply are fine. */
export function langMismatch(reply: string, lang: Lang): boolean {
  const ar = (reply.match(/[\u0600-\u06FF]/g) ?? []).length;
  const la = (reply.match(/[a-z]/gi) ?? []).length;
  if (ar + la < 8) return false;
  const share = ar / (ar + la);
  return lang === 'en' ? share > 0.3 : share < 0.3;
}
export function langFix(lang: Lang): string {
  return lang === 'en'
    ? 'Your last draft was not in English, but the person wrote in English. Rewrite the same answer in English only. Same meaning, same length.'
    : 'Your last draft was not in Egyptian Arabic, but the person wrote in Arabic. Rewrite the same answer in Egyptian Arabic only (medicine names may stay as written). Same meaning, same length.';
}

export type Gender = 'm' | 'f' | null;
export function honorific(g: Gender, lang: Lang): string {
  if (lang === 'en') return '';
  return g === 'f' ? 'يا حاجة' : 'يا حاج';
}

/** Fixed replies — no model involved. <caregiver> is filled in by the server. */
export function crisisReply(lang: Lang, g: Gender, told = true): string {
  const f = g === 'f';
  if (lang === 'en') {
    return 'I\'m really glad you told me. You matter a lot. ' +
      (told ? 'I\'ve let <caregiver> know so they can call you now. ' : 'Please call someone you love right now. ') +
      'If you feel in danger, call 123 (ambulance) or 16328 (mental health support, 24/7). I\'m right here with you.';
  }
  return `أنا مبسوط إنك ${f ? 'قلتيلي' : 'قلتلي'} ${honorific(g, lang)}، و${f ? 'إنتي غالية' : 'إنت غالي'} علينا قوي. ` +
    (told ? 'بلغت <caregiver> عشان يكلمك دلوقتي. ' : `${f ? 'كل\u0651مي' : 'كل\u0651م'} حد بتحبه دلوقتي. `) +
    `لو ${f ? 'حاسة' : 'حاسس'} بخطر، اتصل${f ? 'ي' : ''} ب\u0640 ١٢٣ (الإسعاف) أو ١٦٣٢٨ (خط الدعم النفسي، ٢٤ ساعة). وأنا ${f ? 'معاكي' : 'معاك'} هنا.`;
}

export function painAfterFallReply(lang: Lang, g: Gender, told = true): string {
  if (lang === 'en') {
    return 'Please don\'t move much. ' +
      (told ? 'I\'ve told <caregiver> and they\'re on their way to check on you. ' : 'Please call someone in your family now. ') +
      'If it\'s very bad, call 123 for an ambulance.';
  }
  const f = g === 'f';
  return `${f ? 'متتحركيش' : 'متتحركش'} كتير ${honorific(g, lang)}، ` +
    (told ? `أنا بلغت <caregiver> وجاي يطمن ${f ? 'عليكي' : 'عليك'}. ` : `${f ? 'كل\u0651مي' : 'كل\u0651م'} حد من العيلة دلوقتي. `) +
    `لو الوجع شديد ${f ? 'اتصلي' : 'اتصل'} بالإسعاف ١٢٣.`;
}

export function chestReply(lang: Lang, g: Gender, told = true): string {
  if (lang === 'en') {
    return 'Please sit down and rest right now, and don\'t move around. Call an ambulance now: 123. ' +
      (told ? 'I\'ve told <caregiver> so they can call you. ' : 'Please call someone in your family now too. ') +
      'I\'m right here with you.';
  }
  const f = g === 'f';
  return `${f ? 'اقعدي وارتاحي' : 'اقعد وارتاح'} دلوقتي ${f ? 'ومتتحركيش' : 'ومتتحركش'} ${honorific(g, lang)}. ` +
    `${f ? 'اتصلي' : 'اتصل'} بالإسعاف ١٢٣ دلوقتي. ` +
    (told ? 'بلغت <caregiver> عشان يكلمك. ' : `و${f ? 'كل\u0651مي' : 'كل\u0651م'} حد من العيلة دلوقتي. `) +
    `وأنا ${f ? 'معاكي' : 'معاك'} هنا.`;
}
