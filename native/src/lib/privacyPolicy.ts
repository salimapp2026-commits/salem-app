// Salem's privacy policy, English first, Arabic below (the app ships English, LTR).
// Shown at sign-up (a required tick) and once to every signed-in account whose
// agreement is older than PRIVACY_VERSION (src/lib/privacyConsent.ts).
//
// RELEASE RULE: describe only what ships in the APK people have. Checked 2026-12-07
// against: notify-fanout (OneSignal), rafiq-chat / rafiq-family-chat (what goes to Fireworks, crisis + chest +
// fall + injury-photo alerts, photo reading and the medical file), consentCopy.ts (the
// in-chat Allow, which stays), messaging (restored 2026-10-14), no in-app calls,
// role chosen once, export + delete in Settings.
//   • Voice messages are NOT in this version: the app has no mic yet. Add them here
//     (recordings deleted as soon as they become text) in the same build as the mic.
//   • Keep the retention claims exactly as consentCopy.ts says them: Fireworks says it
//     doesn't keep WRITTEN text; nothing sent is used for training.
// Bump PRIVACY_VERSION whenever the meaning changes: everyone is asked again.

export const PRIVACY_VERSION = '2026-12-14';
export const PRIVACY_UPDATED = { en: '14 December 2026', ar: '١٤ ديسمبر ٢٠٢٦' };

export type PolicySection = { en: { h: string; p: string[] }; ar: { h: string; p: string[] } };

export const POLICY: PolicySection[] = [
  {
    en: { h: 'About Salem', p: [
      'Salem connects older people ("seniors") with their family caregivers and their doctors. This policy explains, in plain words, what Salem collects, who can see it, where it goes, and what you agree to when you create an account.',
      'Salem is in a test (beta) phase. Rafiq, the assistant inside Salem, is not a doctor and can make mistakes.',
    ] },
    ar: { h: 'عن سَليم', p: [
      '«سَليم» بيربط كبار السن بأهلهم اللي بيرعوهم وبدكاترتهم. السياسة دي بتشرح ببساطة إيه اللي «سَليم» بيجمعه، مين يقدر يشوفه، بيروح فين، وإنت بتوافق على إيه لما تعمل حساب.',
      '«سَليم» لسه في مرحلة تجربة. «رفيق»، المساعد اللي جوه التطبيق، مش دكتور وممكن يغلط.',
    ] },
  },
  {
    en: { h: 'What we collect', p: [
      '• Account: your name, email or phone number, and your role (senior, family member or doctor). The role is chosen once and can\'t be changed.',
      '• Health: medicines and their times, doses taken or missed, alerts, doctor visit notes and prescriptions, and readings from the Salem Band (a prototype) or from Health Connect on Android if you allow it.',
      '• Messages: the messages you send to people in your care circle and your doctor inside Salem.',
      '• Rafiq: your chats with Rafiq, the photos you send it, mood check-ins and plans (like a walk or cooking).',
      '• Your health history, if you or your main caregiver fill it in: conditions, allergies, weight and height.',
      '• Location: only if you turn it on. It is sent with an SOS or an urgent alert to your care circle. Doctors never see your location.',
      '• Camera: only when you scan a pairing code or take a photo for Rafiq. The scanner reads the code on your phone; it keeps no picture and sends nothing.',
    ] },
    ar: { h: 'بنجمع إيه', p: [
      '• الحساب: اسمك، إيميلك أو رقم تليفونك، ودورك (كبير سن، حد من الأهل، أو دكتور). الدور بيتختار مرة واحدة ومينفعش يتغير.',
      '• الصحة: الأدوية ومواعيدها، الجرعات اللي اتاخدت أو فاتت، التنبيهات، ملاحظات زيارات الدكتور والروشتات، والقراءات من سوار «سَليم» (نسخة تجريبية) أو من Health Connect على أندرويد لو سمحت بده.',
      '• الرسايل: الرسايل اللي بتبعتها لأهلك في دايرة الرعاية ولدكتورك جوه «سَليم».',
      '• رفيق: كلامك مع رفيق، والصور اللي بتبعتهاله، وحالتك المزاجية وخططك (زي المشي أو الطبخ).',
      '• تاريخك الصحي، لو إنت أو اللي بيرعاك الأساسي ملّيتوه: الحالات الصحية، والحساسية، والوزن والطول.',
      '• المكان: بس لو إنت شغّلته. بيتبعت مع نداء الاستغاثة (SOS) أو التنبيه العاجل لأهلك في دايرة الرعاية. الدكاترة عمرهم ما بيشوفوا مكانك.',
      '• الكاميرا: بس لما تمسح كود الربط أو تصوّر صورة لرفيق. المسح بيقرا الكود على موبايلك؛ مش بيحتفظ بأي صورة ومش بيبعت حاجة.',
    ] },
  },
  {
    en: { h: 'If you are a senior: what you agree to', p: [
      '• Your family in the care circle see what their permissions allow: your readings, medicines, doses and alerts. Your doctor sees the health data shared with them.',
      '• Rafiq\'s smart chat is off until you press "Turn on" in the chat. When it is on, what you write to Rafiq, the photos you send, your medicine names and times, your latest readings (heart rate, temperature, steps) with Rafiq\'s summary of them, your health history (conditions, allergies, weight, height, and the values the lab marked on your latest result, used for food advice and a food plan), and how Rafiq addresses you (يا حاج / يا حاجة) are sent to Fireworks AI, a company in the USA that runs the program. Your name, phone number and location are not sent — but a photo carries whatever is printed on it (a lab report usually shows your name). The company says it doesn\'t keep written text and doesn\'t use anything sent to it for training.',
      '• Your chats with Rafiq are saved in your account. Your family and your doctor can\'t read them.',
      '• Your health history: family members allowed to see your health can see it; only you and your main caregiver can change it (Settings or More → Health history).',
      '• Safety: if you tell Rafiq you are in danger, that you fell and are in pain, or that you have chest pain or can\'t breathe, or you send a photo of an injury, Rafiq alerts your family right away (with your location, if you turned location on).',
      '• Photos: Rafiq looks at each photo once. Most photos are deleted right after. For a photo of food or anything else that isn\'t medical, Rafiq keeps a short description of it and any words in it with your chat, so it can answer your follow-up questions; it is deleted with your chat. A lab result, an X-ray or a medical paper (a prescription, a doctor\'s letter or report, or a meter\'s screen) is kept in your medical file, and so is one a family member in your circle sends Rafiq about you (it says who sent it). Rafiq gives a careful first reading (for example, the values the lab marked high or low, or "this X-ray might show a possible break"), and compares a new lab result with your previous one: if the values are not better, it advises you to book a doctor visit — this is not a diagnosis, Rafiq never says a result is normal, and you should always go over it with your doctor. If you turned on "Let my family see the lab tests and X-rays I send", your main caregiver is told that a result arrived, and family members who are allowed to see your health can open it under "Lab results & X-rays". Your doctor doesn\'t see it there. Rafiq reads a medical paper for you in simple words; if the paper writes a diagnosis, Rafiq asks before adding it to your health history.',
      '• If you allow it, your family is told your mood and your plans — never your words.',
      '• Eating: when you tell Rafiq you ate, Rafiq asks you once if it may tell your family when they ask. If you say yes, the family members allowed to see your health can ask Rafiq whether you ate, what and when (the last 7 days) — never your chat. Your doctor can\'t. To stop it and delete what was kept, write to Rafiq "don\'t tell my family what I eat".',
      '• Rafiq adds a medicine to your list, adds a diagnosis to your health history, or sends a message to someone in your circle only when you ask (or it asks you) and you press Yes. Your main caregiver is told when a medicine is added.',
      '• Rafiq ML, Salem\'s own program, checks your band readings for unusual changes. It runs on Salem\'s servers and uses no outside AI.',
      '• You can turn Rafiq\'s smart chat, mood sharing and photo sharing off at any time in Settings.',
    ] },
    ar: { h: 'لو إنت كبير السن: إنت بتوافق على إيه', p: [
      '• أهلك في دايرة الرعاية بيشوفوا اللي صلاحياتهم بتسمح بيه: قراياتك وأدويتك وجرعاتك والتنبيهات. ودكتورك بيشوف البيانات الصحية اللي اتشاركت معاه.',
      '• الدردشة الذكية مع رفيق مقفولة لحد ما تدوس «شغّل» في الشات. لما تشتغل، اللي بتكتبه لرفيق، والصور اللي بتبعتها، وأسماء أدويتك ومواعيدها، وآخر قراياتك (النبض والحرارة والخطوات) وملخص رفيق عنها، وتاريخك الصحي (الحالات والحساسية والوزن والطول، والقيم اللي المعمل علّم عليها في آخر تحليل، عشان نصايح الأكل ونظام الأكل)، وإزاي رفيق بيناديك (يا حاج / يا حاجة)، بيتبعتوا لشركة Fireworks AI في أمريكا اللي بتشغّل البرنامج. اسمك ورقم تليفونك ومكانك مش بيتبعتوا — بس الصورة بتتبعت بكل اللي مكتوب فيها (ورقة التحليل غالباً عليها اسمك). الشركة بتقول إنها مش بتحتفظ بالكلام المكتوب، ومش بتستخدم أي حاجة بتتبعتلها في التدريب.',
      '• كلامك مع رفيق بيتحفظ في حسابك. أهلك ودكتورك مش بيقدروا يقروه.',
      '• تاريخك الصحي: اللي من أهلك مسموح لهم يشوفوا صحتك يقدروا يشوفوه، وإنت واللي بيرعاك الأساسي بس اللي تقدروا تعدّلوه (الإعدادات أو المزيد ← التاريخ الصحي).',
      '• الأمان: لو قلت لرفيق إنك في خطر، أو إنك وقعت وبتتوجع، أو إن عندك وجع في صدرك أو مش قادر تاخد نفسك، أو بعت صورة لإصابة، رفيق بيبلّغ أهلك على طول (ومعاها مكانك لو إنت مشغّله).',
      '• الصور: رفيق بيبص على كل صورة مرة واحدة. أغلب الصور بتتمسح على طول. لو الصورة لأكل أو لأي حاجة مش طبية، رفيق بيحتفظ بوصف قصير ليها وبالكلام المكتوب فيها مع الشات بتاعك، عشان يقدر يرد على أسئلتك بعدها؛ وبيتمسح مع الشات. نتيجة التحليل أو الأشعة أو الورقة الطبية (روشتة، أو جواب أو تقرير من الدكتور، أو شاشة جهاز قياس) بتتحفظ في ملفك الطبي، وكمان اللي حد من أهلك في الدايرة بيبعته لرفيق عنك (ومكتوب مين اللي بعته). رفيق بيدّي قراية أولية بحذر (زي القيم اللي المعمل علّم عليها عالي أو واطي، أو «الأشعة دي ممكن يكون فيها كسر»)، وبيقارن نتيجة التحليل الجديدة باللي قبلها: لو القيم مش أحسن، بينصحك تحجز ميعاد مع الدكتور — ده مش تشخيص، ورفيق عمره ما بيقول إن النتيجة طبيعية، ولازم دايماً تراجعها مع دكتورك. لو شغّلت «خلّي أهلي يشوفوا التحاليل والأشعة اللي ببعتها»، اللي بيرعاك الأساسي بيتبلّغ إن في نتيجة وصلت، واللي من أهلك مسموح لهم يشوفوا صحتك يقدروا يفتحوها من «التحاليل والأشعة». دكتورك مش بيشوفها هناك. رفيق بيقرالك الورقة الطبية بكلام بسيط، ولو مكتوب فيها تشخيص، بيسألك الأول قبل ما يضيفه لتاريخك الصحي.',
      '• لو سمحت بده، أهلك بيعرفوا حالتك المزاجية وخططك — عمرهم ما بيشوفوا كلامك.',
      '• الأكل: لما تقول لرفيق إنك أكلت، بيسألك مرة لو يقدر يقول لأهلك لما يسألوا. لو وافقت، اللي من أهلك مسموح لهم يشوفوا صحتك يقدروا يسألوا رفيق أكلت ولا لأ، وإيه، وإمتى (آخر 7 أيام) — من غير الشات بتاعك. دكتورك مش بيقدر. عشان توقف ده وتمسح اللي اتحفظ، اكتب لرفيق «متقولش لأهلي أكلت إيه».',
      '• رفيق بيضيف دوا لقايمتك، أو تشخيص لتاريخك الصحي، أو بيبعت رسالة لحد في دايرتك، بس لما إنت تطلب (أو هو يسألك) وتدوس «أيوه». واللي بيرعاك الأساسي بيتبلّغ لما دوا يتضاف.',
      '• «رفيق ML»، برنامج «سَليم» نفسه، بيراجع قرايات السوار عشان يلاحظ أي تغيير مش معتاد. بيشتغل على سيرفرات «سَليم» ومش بيستخدم أي ذكاء اصطناعي من برّه.',
      '• تقدر تقفل دردشة رفيق الذكية ومشاركة المزاج ومشاركة الصور في أي وقت من الإعدادات.',
    ] },
  },
  {
    en: { h: 'If you are a family caregiver: what you agree to', p: [
      '• You see the senior\'s data that your permissions in the care circle allow. Keep it private and use it only to care for them.',
      '• You receive alerts about the senior: SOS, urgent Rafiq alerts (danger, a fall with pain, chest pain, an injury photo), missed doses and readings that need attention. An emergency alert can include the senior\'s location.',
      '• You can ask Rafiq about the senior only if the senior turned it on and you press "Allow" in your chat. Then your question and the senior\'s medicine names and times, today\'s doses, readings, Rafiq\'s summary and the senior\'s health history (if you are allowed to see their health) are sent to Fireworks AI in the USA. Neither your name nor the senior\'s is sent.',
      '• You can also send Rafiq a photo. It goes to Fireworks AI with everything printed on it, Rafiq looks at it once. For a photo of food or anything else that isn\'t medical, the photo is not kept, but Rafiq keeps a short description of it and any words in it in your own chat, so it can answer follow-up questions. A lab result, an X-ray or a medical paper you send is saved in the senior\'s medical file with your name on it (the senior can see it, and so can family members the senior lets see lab results and X-rays), and a new lab result is compared with the previous one. For a medicine or any other medical photo, Rafiq gives a careful first reading or points you to the doctor, and the photo is not kept. Nobody is told when you send a photo. If you are the senior\'s main caregiver and a paper writes a diagnosis, Rafiq asks you before adding it to the senior\'s health history.',
      '• You see the senior\'s lab results and X-rays sent to Rafiq only if the senior turned on sharing them.',
      '• You never see the senior\'s chats with Rafiq.',
      '• Medicines and notes you add are seen by the care circle.',
    ] },
    ar: { h: 'لو إنت من الأهل اللي بيرعوا: إنت بتوافق على إيه', p: [
      '• بتشوف بيانات كبير السن اللي صلاحياتك في دايرة الرعاية بتسمح بيها. خليها سرّية واستخدمها بس عشان ترعاه.',
      '• بتوصلك تنبيهات عن كبير السن: نداء الاستغاثة، وتنبيهات رفيق العاجلة (خطر، وقعة مع وجع، وجع في الصدر، صورة إصابة)، والجرعات اللي فاتت، والقرايات اللي محتاجة اهتمام. التنبيه العاجل ممكن يكون معاه مكان كبير السن.',
      '• تقدر تسأل رفيق عن كبير السن بس لو هو شغّل ده وإنت دوست «اسمح» في الشات بتاعك. ساعتها سؤالك وأسماء أدويته ومواعيدها وجرعات النهارده وقراياته وملخص رفيق وتاريخه الصحي (لو مسموح لك تشوف صحته) بيتبعتوا لشركة Fireworks AI في أمريكا. لا اسمك ولا اسمه بيتبعت.',
      '• تقدر كمان تبعت لرفيق صورة. بتتبعت لـFireworks AI بكل اللي مكتوب فيها، ورفيق بيبص عليها مرة واحدة. لو الصورة لأكل أو لأي حاجة مش طبية، الصورة مش بتتحفظ، بس رفيق بيحتفظ بوصف قصير ليها وبالكلام المكتوب فيها في الشات بتاعك إنت، عشان يرد على أسئلتك بعدها. نتيجة التحليل أو الأشعة أو الورقة الطبية اللي بتبعتها بتتحفظ في الملف الطبي لكبير السن ومكتوب عليها اسمك (كبير السن بيشوفها، وكمان اللي من العيلة مسموح لهم يشوفوا التحاليل والأشعة)، ونتيجة التحليل الجديدة بتتقارن باللي قبلها. لو دوا أو أي صورة طبية تانية، رفيق بيدّي قراية أولية بحذر أو بيقولك تروح للدكتور، والصورة مش بتتحفظ. محدش بيتبلّغ لما تبعت صورة. ولو إنت اللي بترعاه الأساسي وفي الورقة تشخيص مكتوب، رفيق بيسألك الأول قبل ما يضيفه لتاريخه الصحي.',
      '• بتشوف التحاليل والأشعة اللي كبير السن بعتها لرفيق بس لو هو شغّل مشاركتها.',
      '• عمرك ما هتشوف كلام كبير السن مع رفيق.',
      '• الأدوية والملاحظات اللي بتضيفها بتشوفها دايرة الرعاية.',
    ] },
  },
  {
    en: { h: 'If you are a doctor', p: [
      '• You see the health data your patients share with you, and you can message them and their family inside Salem. You never see a patient\'s location or their chats with Rafiq.',
    ] },
    ar: { h: 'لو إنت دكتور', p: [
      '• بتشوف البيانات الصحية اللي مرضاك بيشاركوها معاك، وتقدر تراسلهم وتراسل أهلهم جوه «سَليم». عمرك ما بتشوف مكان المريض ولا كلامه مع رفيق.',
    ] },
  },
  {
    en: { h: 'What we don\'t do', p: [
      'Salem has no in-app voice calls: a call button opens your phone\'s own dialer, and the call never reaches Salem. We don\'t sell your data and we don\'t show ads.',
    ] },
    ar: { h: 'إحنا مش بنعمل إيه', p: [
      '«سَليم» مفيهوش مكالمات صوتية جوه التطبيق: زرار الاتصال بيفتح تطبيق الاتصال في تليفونك، والمكالمة عمرها ما بتوصل لـ«سَليم». مش بنبيع بياناتك ومفيش إعلانات.',
    ] },
  },
  {
    en: { h: 'Who runs parts of Salem for us', p: [
      'Supabase (the database and file storage), OneSignal (notifications) and Fireworks AI (Rafiq\'s smart chat and photo reading, only when it is turned on). They handle your data only to run Salem.',
    ] },
    ar: { h: 'مين بيشغّل أجزاء من «سَليم»', p: [
      'Supabase (قاعدة البيانات وتخزين الملفات)، وOneSignal (الإشعارات)، وFireworks AI (دردشة رفيق الذكية وقراية الصور، بس لما تكون شغّالة). بيتعاملوا مع بياناتك بس عشان يشغّلوا «سَليم».',
    ] },
  },
  {
    en: { h: 'Your rights', p: [
      'At any time you can download a copy of your data or delete your account from Settings. Deletion happens after a 30-day grace period, which you can cancel. These rights follow data protection laws such as the PDPL and the GDPR.',
    ] },
    ar: { h: 'حقوقك', p: [
      'في أي وقت تقدر تنزّل نسخة من بياناتك أو تمسح حسابك من الإعدادات. المسح بيحصل بعد مهلة ٣٠ يوم تقدر تلغيها. الحقوق دي ماشية مع قوانين حماية البيانات زي PDPL واللائحة الأوروبية (GDPR).',
    ] },
  },
  {
    en: { h: 'Security', p: [
      'Each account can reach only the data its care circle allows; the database checks this on every request. Data is encrypted while it travels.',
    ] },
    ar: { h: 'الأمان', p: [
      'كل حساب يقدر يوصل بس للبيانات اللي دايرة الرعاية بتسمح بيها، وقاعدة البيانات بتتأكد من ده في كل طلب. والبيانات متشفّرة وهي بتتنقل.',
    ] },
  },
  {
    en: { h: 'Changes', p: [
      'If this policy changes in a way that matters, Salem shows you the new version and asks you to agree again before you continue.',
    ] },
    ar: { h: 'التغييرات', p: [
      'لو السياسة دي اتغيرت في حاجة مهمة، «سَليم» هيوريك النسخة الجديدة ويطلب موافقتك تاني قبل ما تكمل.',
    ] },
  },
];
