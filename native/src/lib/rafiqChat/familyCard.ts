// Rafiq chat card for the caregiver (spec §7). Pure (tests/rafiqFamilyCard.test.ts).
// Only what the elder chose to share, from rafiq_family_summary (never a word of the chat,
// never plan descriptions, never doctors): the gentle concern, recent plans (activity +
// done / not done), shared lab reports / X-rays (count), and a banner when Rafiq raised an
// urgent alert from the chat that nobody has acknowledged yet.
export type Summary = {
  chat_enabled: boolean;
  mood_shared: boolean;
  images_shared: boolean;
  concern: { status: string; started_on: string | null } | null;
  plans: { activity: string; status: string; due_at: string }[] | null;
  files: { kind: string }[] | null;
};
export type Lang = 'ar' | 'en';
export type CardModel =
  | { show: false }
  | {
      show: true;
      urgent: string | null;
      concern: string | null;
      plans: { label: string; mark: '✔' | '✕' | '•' }[];
      files: string | null;
      note: string | null;   // e.g. "chose not to share"
    };

const ACT: Record<string, Record<Lang, string>> = {
  cook: { en: 'Cooking', ar: 'طبخ' },
  walk: { en: 'A walk', ar: 'مشي' },
  visit: { en: 'A visit', ar: 'زيارة' },
  doctor: { en: 'Doctor visit', ar: 'زيارة الدكتور' },
  other: { en: 'A plan', ar: 'خطة' },
};
const MARK = { done: '✔', skipped: '✕' } as const;

export function familyCard(s: Summary | null, openUrgent: boolean, name: string, lang: Lang): CardModel {
  if (!s || !s.chat_enabled) return { show: false };
  const n = name.trim() || (lang === 'en' ? 'Your relative' : 'قريبك');
  const urgent = openUrgent
    ? (lang === 'en' ? `Rafiq raised an urgent alert for ${n}. Open Alerts.` : `رفيق بعت تنبيه عاجل عن ${n}. افتح التنبيهات.`)
    : null;
  const concern = s.mood_shared && s.concern && s.concern.status !== 'closed'
    ? (lang === 'en'
      ? `Rafiq noticed ${n}'s mood hasn't been at its best lately. This is not a diagnosis, but it may be a good time to sit and talk.`
      : `رفيق لاحظ إن مزاج ${n} مش أحسن حاجة الأيام اللي فاتت. ده مش تشخيص، بس ممكن يكون وقت حلو تقعدوا وتتكلموا مع بعض.`)
    : null;
  const plans = s.mood_shared
    ? (s.plans ?? []).slice(0, 5).map((p) => ({
        label: (ACT[p.activity] ?? ACT.other)[lang],
        mark: (MARK[p.status as keyof typeof MARK] ?? '•') as '✔' | '✕' | '•',
      }))
    : [];
  const fileCount = s.images_shared ? (s.files ?? []).length : 0;
  const files = fileCount
    ? (lang === 'en' ? `${fileCount} lab report${fileCount === 1 ? '' : 's'} / X-ray${fileCount === 1 ? '' : 's'} shared` : `${fileCount} تحاليل / أشعة متشاركة`)
    : null;
  const note = !s.mood_shared && !s.images_shared
    ? (lang === 'en' ? `${n} uses Rafiq chat and keeps it private.` : `${n} بيستخدم رفيق ومحتفظ بيه لنفسه.`)
    : !concern && !plans.length && !files
      ? (lang === 'en' ? 'Nothing new from Rafiq chat this week.' : 'مفيش جديد من رفيق الأسبوع ده.')
      : null;
  return { show: true, urgent, concern, plans, files, note };
}
