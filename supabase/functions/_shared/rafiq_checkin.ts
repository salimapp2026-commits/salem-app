// Rafiq chat, Phase C: proactive messages + the gentle mood concern. Pure (tested in
// tests/rafiqCheckin.test.ts); rafiq-checkin does the reading, writing and pushing.
//
// Every 30 minutes, for each elder with Rafiq chat on (test accounts only until the
// privacy policy is updated), at most ONE of these, in this order:
//   1. plan follow-up   a pending plan past due_at + 1 h (and at most 24 h old) → "عملت…؟"
//   2. ML check-in      a new Rafiq ML result at "watch" or higher (ml_min_level) → one
//                       gentle "how are you?" per result. No diagnosis, no numbers.
//   3. check-in         no message from the elder for 6 daytime hours → one per day
// Limits for all three together: 3 a day, 2 h apart, never in quiet hours (22:00–08:00
// Cairo), never while an SOS or fall alert is open.
// The concern (once a day, at concern_hour): mood low on ≥ 4 of the last 7 days (or 3 +
// a Rafiq ML activity/sleep drop), mood sharing on → the family is told ONCE, then at
// most every 14 days. Never a diagnosis word, never the elder's words.
import type { Gender, Lang } from './crisis.ts';

export type ProactiveCfg = {
  enabled: boolean;
  max_per_day: number;
  min_gap_hours: number;
  quiet_start: string;            // "HH:MM" Cairo
  quiet_end: string;
  idle_hours: number;
  followup_after_hours: number;
  followup_max_age_hours: number;
  ml_min_level: 'watch' | 'alert' | 'urgent';
  ml_max_age_hours: number;
  concern_hour: number;           // Cairo hour of the daily concern pass
  concern_window_days: number;
  concern_low_days: number;
  concern_low_days_with_ml: number;
  concern_mood_max: number;       // a day is "low" when its average mood ≤ this
  concern_repeat_days: number;
};

export const DEFAULT_PROACTIVE: ProactiveCfg = {
  enabled: false,
  max_per_day: 3,
  min_gap_hours: 2,
  quiet_start: '22:00',
  quiet_end: '08:00',
  idle_hours: 6,
  followup_after_hours: 1,
  followup_max_age_hours: 24,
  ml_min_level: 'watch',
  ml_max_age_hours: 36,
  concern_hour: 19,
  concern_window_days: 7,
  concern_low_days: 4,
  concern_low_days_with_ml: 3,
  concern_mood_max: -0.5,
  concern_repeat_days: 14,
};

export function mergeProactive(raw: unknown): ProactiveCfg {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_PROACTIVE } as Record<string, unknown>;
  for (const [k, v] of Object.entries(DEFAULT_PROACTIVE)) {
    if (typeof r[k] === typeof v) out[k] = r[k];
  }
  const c = out as ProactiveCfg;
  c.max_per_day = Math.max(0, Math.min(3, c.max_per_day));     // never more than 3 (spec)
  if (!['watch', 'alert', 'urgent'].includes(c.ml_min_level)) c.ml_min_level = 'watch';
  return c;
}

// ── Cairo time ─────────────────────────────────────────────────────────────

/** Cairo local date + minutes since midnight (Egypt's summer time handled by Intl). */
export function cairo(now: Date): { day: string; minutes: number; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: hour * 60 + Number(p.minute), hour };
}

const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return (h || 0) * 60 + (m || 0); };

export function inQuiet(minutes: number, start: string, end: string): boolean {
  const a = hm(start), b = hm(end);
  return a > b ? minutes >= a || minutes < b : minutes >= a && minutes < b;
}

// ── The decision ───────────────────────────────────────────────────────────

const LEVEL_ORDER = { normal: 0, watch: 1, alert: 2, urgent: 3 } as const;
export const levelAtLeast = (level: string, min: keyof typeof LEVEL_ORDER) =>
  (LEVEL_ORDER[level as keyof typeof LEVEL_ORDER] ?? 0) >= LEVEL_ORDER[min];

export type ElderState = {
  sentToday: { kind: string; ref: string; sent_at: string }[];   // rafiq_proactive rows of this Cairo day
  lastProactiveAt: string | null;
  lastElderMessageAt: string | null;
  openAlert: boolean;                                             // SOS / fall not resolved
  plans: { id: string; activity: string; description: string; due_at: string; status: string }[];
  score: { scored_for: string; level: string; learning: boolean; created_at: string } | null;
  mlSentFor: string[];                                            // scored_for values already checked in on
};

export type Decision =
  | { kind: 'followup'; ref: string; plan: { id: string; activity: string; description: string } }
  | { kind: 'ml_checkin'; ref: string }
  | { kind: 'checkin'; ref: string }
  | { kind: 'none'; why: string };

export function decide(s: ElderState, now: Date, cfg: ProactiveCfg): Decision {
  const c = cairo(now);
  const t = now.getTime();
  if (inQuiet(c.minutes, cfg.quiet_start, cfg.quiet_end)) return { kind: 'none', why: 'quiet' };
  if (s.openAlert) return { kind: 'none', why: 'open_alert' };
  if (s.sentToday.length >= cfg.max_per_day) return { kind: 'none', why: 'daily_limit' };
  if (s.lastProactiveAt && t - Date.parse(s.lastProactiveAt) < cfg.min_gap_hours * 3600_000) return { kind: 'none', why: 'gap' };

  // 1. plan follow-up: the oldest pending plan that is due + 1 h, at most 24 h old
  const due = s.plans
    .filter((p) => p.status === 'pending')
    .filter((p) => { const d = Date.parse(p.due_at); return t >= d + cfg.followup_after_hours * 3600_000 && t - d <= cfg.followup_max_age_hours * 3600_000; })
    .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))[0];
  if (due) return { kind: 'followup', ref: due.id, plan: { id: due.id, activity: due.activity, description: due.description } };

  // 2. ML check-in: a fresh result at or above the level, once per result
  const sc = s.score;
  if (sc && !sc.learning && levelAtLeast(sc.level, cfg.ml_min_level)
      && t - Date.parse(sc.created_at) <= cfg.ml_max_age_hours * 3600_000
      && !s.mlSentFor.includes(sc.scored_for)) {
    return { kind: 'ml_checkin', ref: sc.scored_for };
  }

  // 3. check-in: 6 daytime hours of silence (counted from the end of quiet hours), once a day
  if (s.sentToday.some((x) => x.kind === 'checkin')) return { kind: 'none', why: 'checked_in_today' };
  const quietEnd = hm(cfg.quiet_end);
  const sinceMorningMs = (c.minutes - quietEnd) * 60_000;
  const morning = t - Math.max(0, sinceMorningMs);
  const since = Math.max(morning, s.lastElderMessageAt ? Date.parse(s.lastElderMessageAt) : 0);
  if (t - since >= cfg.idle_hours * 3600_000) return { kind: 'checkin', ref: c.day };
  return { kind: 'none', why: 'nothing_due' };
}

// ── Texts (fixed, gendered, a few variants; no numbers, no diagnosis) ────────

/** The proactive message's language = the elder's PROFILE language (founder, 2026-12-05):
 *  English only for an English profile; everything else (ar, null, unknown) → Arabic. */
export function checkinLang(preferredLocale: string | null | undefined): Lang {
  return String(preferredLocale ?? '').toLowerCase().startsWith('en') ? 'en' : 'ar';
}

/** profiles.gender → Gender (unknown = null, which the texts treat as masculine). */
export function checkinGender(g: string | null | undefined): Gender {
  return g === 'female' ? 'f' : g === 'male' ? 'm' : null;
}


type G = 'm' | 'f';
const g = (gender: Gender): G => (gender === 'f' ? 'f' : 'm');
const pick = <T,>(list: T[], seed: string): T => {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
};

const FOLLOWUP: Record<string, Record<Lang, Record<G, string>>> = {
  cook: {
    ar: { m: 'عملت {d}؟ طلعت حلوة؟ 😄', f: 'عملتي {d}؟ طلعت حلوة؟ 😄' },
    en: { m: 'Did you make {d}? How did it turn out? 😄', f: 'Did you make {d}? How did it turn out? 😄' },
  },
  walk: {
    ar: { m: 'اتمشيت النهارده زي ما قلت؟ 🚶', f: 'اتمشيتي النهارده زي ما قلتي؟ 🚶' },
    en: { m: 'Did you get your walk in today? 🚶', f: 'Did you get your walk in today? 🚶' },
  },
  visit: {
    ar: { m: 'الزيارة كانت عاملة إزاي؟ 😊', f: 'الزيارة كانت عاملة إزاي؟ 😊' },
    en: { m: 'How was the visit? 😊', f: 'How was the visit? 😊' },
  },
  doctor: {
    ar: { m: 'رحت للدكتور؟ طمّني عليك 🌿', f: 'رحتي للدكتورة ولا الدكتور؟ طمّنيني عليكي 🌿' },
    en: { m: 'Did you see the doctor? Let me know how it went 🌿', f: 'Did you see the doctor? Let me know how it went 🌿' },
  },
  other: {
    ar: { m: 'عملت اللي قلت عليه ({d})؟ 😊', f: 'عملتي اللي قلتي عليه ({d})؟ 😊' },
    en: { m: 'Did you get to do it ({d})? 😊', f: 'Did you get to do it ({d})? 😊' },
  },
};

const CHECKIN: Record<Lang, Record<G, string[]>> = {
  ar: {
    m: ['إزيك يا حاج؟ عامل إيه النهارده؟ 🌿', 'وحشتني يا حاج 😊 يومك ماشي إزاي؟', 'يا حاج، طمّني عليك، عامل إيه؟ ☕'],
    f: ['إزيك يا حاجة؟ عاملة إيه النهارده؟ 🌿', 'وحشتيني يا حاجة 😊 يومك ماشي إزاي؟', 'يا حاجة، طمّنيني عليكي، عاملة إيه؟ ☕'],
  },
  en: {
    m: ['Hello! How are you doing today? 🌿', 'I was thinking of you 😊 How is your day going?', 'Just checking in. How are you feeling? ☕'],
    f: ['Hello! How are you doing today? 🌿', 'I was thinking of you 😊 How is your day going?', 'Just checking in. How are you feeling? ☕'],
  },
};

// After a Rafiq ML result: gentle, no reading, no number, no "your heart…", no diagnosis.
const ML_CHECKIN: Record<Lang, Record<G, string[]>> = {
  ar: {
    m: ['يا حاج، حبيت أطمن عليك النهارده 🌿 حاسس بإيه؟', 'إزيك يا حاج؟ نمت كويس امبارح؟ طمّني عليك 😊'],
    f: ['يا حاجة، حبيت أطمن عليكي النهارده 🌿 حاسة بإيه؟', 'إزيك يا حاجة؟ نمتي كويس امبارح؟ طمّنيني عليكي 😊'],
  },
  en: {
    m: ['I just wanted to check on you today 🌿 How are you feeling?', 'How are you? Did you sleep well last night? 😊'],
    f: ['I just wanted to check on you today 🌿 How are you feeling?', 'How are you? Did you sleep well last night? 😊'],
  },
};

/** The language a plan's words are in: Arabic when Arabic letters are at least as many as Latin ones. */
function descLang(s: string): Lang {
  const ar = (s.match(/[\u0600-\u06FF]/g) ?? []).length, en = (s.match(/[a-z]/gi) ?? []).length;
  return ar >= en ? 'ar' : 'en';
}

export function proactiveText(d: Exclude<Decision, { kind: 'none' }>, lang: Lang, gender: Gender, seed: string): string {
  const G = g(gender);
  if (d.kind === 'followup') {
    const t = (FOLLOWUP[d.plan.activity] ?? FOLLOWUP.other)[lang][G];
    const desc = d.plan.description.replace(/[<>{}]/g, '').trim().slice(0, 60);
    // The plan's words in the other language (live 2026-12-08: "عملت molokhia for the kids؟")
    // are never dropped into the sentence: a plain word in the chat's language instead.
    if (!desc || descLang(desc) !== lang) {
      return d.plan.activity === 'cook' ? t.replace('{d}', lang === 'en' ? 'the food' : 'الأكل') : t.replace(/\s*\(\{d\}\)/, '').replace('{d}', lang === 'en' ? 'it' : 'ده');
    }
    return t.replace('{d}', desc);
  }
  return pick((d.kind === 'ml_checkin' ? ML_CHECKIN : CHECKIN)[lang][G], seed);
}

/** The push to the elder: generic on purpose (the push log is readable by the family);
 *  the message itself is in the chat. */
export const PUSH = {
  ar: { title: 'رفيق', body: 'رفيق بيسأل عليك 🌿' },
  en: { title: 'Rafiq', body: 'Rafiq is asking about you 🌿' },
};

// ── The gentle mood concern ────────────────────────────────────────────────

export type MoodRow = { day: string; score: number };

/** Days in the window whose AVERAGE mood is low. */
export function lowMoodDays(rows: MoodRow[], fromDay: string, cfg: ProactiveCfg): string[] {
  const byDay = new Map<string, number[]>();
  for (const r of rows) if (r.day >= fromDay) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r.score]);
  return [...byDay.entries()]
    .filter(([, s]) => s.reduce((a, b) => a + b, 0) / s.length <= cfg.concern_mood_max)
    .map(([d]) => d).sort();
}

/** ML support: an activity or night-movement (sleep) drop among the window's reasons. */
export function mlSupports(reasons: unknown[]): boolean {
  return reasons.some((r) => {
    const x = (r ?? {}) as { code?: string; params?: { part?: string } };
    return x.code === 'activity_down' || x.params?.part === 'move_night' || x.params?.part === 'steps';
  });
}

export function shouldConcern(lowDays: number, ml: boolean, lastNotifiedAt: string | null, now: Date, cfg: ProactiveCfg): boolean {
  const enough = lowDays >= cfg.concern_low_days || (ml && lowDays >= cfg.concern_low_days_with_ml);
  if (!enough) return false;
  return !lastNotifiedAt || now.getTime() - Date.parse(lastNotifiedAt) >= cfg.concern_repeat_days * 86400_000;
}

/** The founder's wording (spec §6), by the elder's gender. No diagnosis word, ever. */
export function concernTexts(name: string, gender: Gender) {
  const n = name.trim() || 'قريبك';
  const ar = gender === 'f'
    ? `لاحظنا إن ${n} مزاجها مش أحسن حاجة الأيام اللي فاتت. ده مش تشخيص، بس ممكن يكون كويس تقعد معاها وتتكلموا، ولو حسيت إنها محتاجة، استشير متخصص نفسي أو دكتور.`
    : `لاحظنا إن ${n} مزاجه مش أحسن حاجة الأيام اللي فاتت. ده مش تشخيص، بس ممكن يكون كويس تقعد معاه وتتكلموا، ولو حسيت إنه محتاج، استشير متخصص نفسي أو دكتور.`;
  const en = `We've noticed ${name.trim() || 'your relative'}'s mood hasn't been at its best these past days. This is not a diagnosis, but it may be good to sit and talk together, and if you feel it's needed, consult a mental-health professional or a doctor.`;
  return { ar: { title: 'رفيق', body: ar }, en: { title: 'Rafiq', body: en } };
}
