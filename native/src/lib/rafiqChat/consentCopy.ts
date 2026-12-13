// Rafiq chat consent: the founder's approved wording (2026-12-04), Arabic first, English
// underneath. Every sentence was checked against what rafiq-chat actually sends
// (docs/rafiq-chat-design.md):
//   • sent to Fireworks: the elder's words (and, after D1/D2, voice + photos), medicine
//     names + times, the latest heart rate / skin temperature / steps, Rafiq ML's
//     summary (rebuilt WITHOUT the name), the يا حاج / يا حاجة choice
//   • never sent: the name, phone number, location (checked 2026-12-04, commit 3a6ef5a)
//   • Fireworks' zero-retention wording names "prompt or generation data" only, not
//     images or audio, so the "not kept" promise is for WRITTEN text only (founder's
//     condition). The no-training promise covers all inference data.
//
// RELEASE RULE: if voice (D1) or photos (D2) are cut, delete their sentences here first.
export type Lines = { icon: string; ar: string; en: string }[];

export const SHORT: Lines = [
  { icon: '💬',
    ar: 'رفيق بيرد عليك بكلامك — كلامك بيتبعت لشركة في أمريكا بتشغّل البرنامج، والكلام المكتوب مش بيتحفظ عندهم',
    en: 'Rafiq answers in your own words — what you say goes to a company in the USA that runs the program; written words aren\'t kept there.' },
  { icon: '🔒', ar: 'أهلك ودكتورك مش بيقروا كلامك', en: 'Your family and your doctor can\'t read your chats.' },
  // step34d (founder, 2026-12-05). Elders who said yes before this line press شغّل again.
  { icon: '👪', ar: 'أهلك في دايرة الرعاية يقدروا يسألوا رفيق عن أدويتك وقراءاتك — عمرهم ما هيشوفوا كلامك معاه',
    en: 'Family in your care circle can ask Rafiq about your medicines and readings — never your chats.' },
  { icon: '🚨', ar: 'لو وقعت وبتتوجع أو في خطر، رفيق هيبلّغ أهلك', en: 'If you fall and are in pain, or you are in danger, Rafiq tells your family.' },
  { icon: '🩺', ar: 'رفيق مش دكتور وممكن يغلط — تقدر تقفله من الإعدادات', en: 'Rafiq is not a doctor and can make mistakes — you can turn it off in Settings.' },
];

export const TITLE = { ar: 'اتكلم مع رفيق', en: 'Chat with Rafiq' };
export const DETAILS_LABEL = { ar: 'التفاصيل', en: 'Details' };

/** The full approved text, behind "التفاصيل". */
export const DETAILS = {
  ar: [
    'رفيق دلوقتي يقدر يرد عليك بكلامك. عشان كده، اللي بتكتبه أو بتقوله لرفيق، والصور اللي بتبعتها، وأسماء أدويتك ومواعيدها، وآخر قراءاتك (النبض والحرارة والخطوات) وملخص رفيق عنها، بتتبعت لشركة Fireworks AI في أمريكا اللي بتشغّل البرنامج. الشركة بتقول إنها مش بتحتفظ بالكلام المكتوب، ومش بتستخدم أي حاجة بتتبعتلها في التدريب. اسمك ورقم تليفونك ومكانك مش بيتبعتوا، والتسجيلات الصوتية بتتمسح أول ما تتحول لكلام.',
    'كلامك مع رفيق بيتحفظ في حسابك، وأهلك ودكتورك مش بيقدروا يقروه. بس لو قلت إنك وقعت وبتتوجع أو إنك في خطر، رفيق هيبلّغ أهلك على طول.',
    'أهلك في دايرة الرعاية يقدروا يسألوا رفيق عن أدويتك وقراءاتك؛ ولما يسألوا، أسماء أدويتك ومواعيدها وقراءاتك بتتبعت لنفس الشركة. عمرهم ما هيشوفوا كلامك مع رفيق.',
    'رفيق مش دكتور وممكن يغلط. تقدر تقفله في أي وقت من الإعدادات.',
  ],
  en: [
    'Rafiq can now answer you in your own words. To do this, what you write or say to Rafiq, the photos you send, your medicine names and times, and your latest readings (heart rate, temperature, steps) with Rafiq\'s summary of them are sent to Fireworks AI, a company in the USA that runs the program. The company says it doesn\'t keep written text, and doesn\'t use anything sent to it for training. Your name, phone number and location are not sent, and voice recordings are deleted as soon as they are turned into text.',
    'Your chats with Rafiq are saved in your account; your family and your doctor can\'t read them. But if you say you fell and are in pain, or that you are in danger, Rafiq tells your family right away.',
    'Family in your care circle can ask Rafiq about your medicines and readings; when they ask, your medicine names and times and your readings go to the same company. They never see your chats with Rafiq.',
    'Rafiq is not a doctor and can make mistakes. You can turn it off at any time in Settings.',
  ],
};

export const ADDRESS = { ar: 'تحب رفيق يناديك إزاي؟', en: 'How should Rafiq call you?' };
export const HONORIFIC = { male: 'يا حاج', female: 'يا حاجة' } as const;

export const SHARE_MOOD = { ar: 'خلّي أهلي يعرفوا حالتي المزاجية وخططي زي الطبخ والمشي (من غير كلامي)', en: 'Let my family know my mood and my plans, like cooking and walking (never my words)' };
export const SHARE_IMAGES = { ar: 'خلّي أهلي يشوفوا التحاليل والأشعة اللي ببعتها', en: 'Let my family see the lab tests and X-rays I send' };

export const TURN_ON = { ar: 'شغّل', en: 'Turn on' };
export const NOT_NOW = { ar: 'مش دلوقتي', en: 'Not now' };
export const PICK_FIRST = { ar: 'اختار يا حاج أو يا حاجة الأول', en: 'Choose يا حاج or يا حاجة first' };
export const SAVE_FAILED = { ar: 'محصلش حفظ. جرّب تاني.', en: 'Couldn\'t save. Please try again.' };

/** The line that is new in step34d: marked "جديد · New" for elders who said yes before it. */
export const FAMILY_LINE_ICON = '👪';
export const NEW_BADGE = 'جديد · New';

// ── Caregiver consent (step34d, founder's approved wording 2026-12-05) ────────────────
// Sent to Fireworks when a caregiver asks: the question, the elder's medicine names +
// times, today's doses, readings and Rafiq ML's summary. Never: either name, the elder's
// own chat. RELEASE RULE: the retention claim is the same as the elder's (written text).
export function familyCopy(name: string, gender: 'male' | 'female' | null) {
  const f = gender === 'female';
  const his = f ? 'her' : 'his';
  return {
    TITLE: { ar: `اسأل رفيق عن ${name}`, en: `Ask Rafiq about ${name}` },
    SHORT: [
      { icon: '💬',
        ar: `اسأل رفيق عن أدوية ${name} ${f ? 'وقراءاتها' : 'وقراءاته'} — سؤالك ${f ? 'وأدويتها وقراءاتها' : 'وأدويته وقراءاته'} بتتبعت لشركة في أمريكا، والكلام المكتوب مش بيتحفظ عندهم`,
        en: `Ask Rafiq about ${name}'s medicines and readings — your question and ${his} medicines and readings go to a company in the USA; written words aren't kept there.` },
      { icon: '🔒', ar: `رفيق مش بيشوف كلام ${name} معاه، ومحدش غيرك بيقرا أسئلتك`,
        en: `Rafiq never sees ${name}'s own chats, and only you can read your questions.` },
      { icon: '🩺', ar: 'رفيق مش دكتور وممكن يغلط — لو في حاجة مقلقة كلّم الدكتور',
        en: 'Rafiq is not a doctor and can make mistakes — if something worries you, call the doctor.' },
    ] as Lines,
  };
}

// ── step34e (founder, 2026-12-07): Rafiq does things, and the consent is a message ────
// The consent is no longer a separate screen: Rafiq shows it as a message the first time
// the chat opens (Allow / Not now), in the app's language; it is turned off in Settings.
// The approved lines above are shown unchanged; this line is added for the actions.
export const ACTIONS_ICON = '🤝';
export const ACTIONS_LINE = {
  ar: 'رفيق يقدر يضيف دوا أو يبعت رسالة لحد من أهلك لما تطلب — بعد ما توافق بس، ولما تضيف دوا اللي بيرعاك بيعرف. وأهلك كمان يقدروا يبعتولك رسالة عن طريق رفيق.',
  en: 'Rafiq can add a medicine or send a message to your family when you ask — only after you say yes, and your caregiver is told about a new medicine. Your family can also send you messages through Rafiq.',
};
/** The elder's lines in the chat message: the approved ones + the actions line. */
export function elderConsentLines(): Lines {
  return [...SHORT.slice(0, 3), { icon: ACTIONS_ICON, ...ACTIONS_LINE }, ...SHORT.slice(3)];
}
export function familyRelayLine(name: string, gender: 'male' | 'female' | null) {
  const f = gender === 'female';
  return {
    icon: '💌',
    ar: `تقدر تكتب «${f ? 'قولها' : 'قوله'} …» ورفيق يوصّل كلامك ل${name} في رفيق، بعد ما توافق.`,
    en: `You can write "tell ${f ? 'her' : 'him'} …" and Rafiq passes it to ${name} in Rafiq, after you confirm.`,
  };
}
export const ALLOW = { ar: 'اسمح', en: 'Allow' };
