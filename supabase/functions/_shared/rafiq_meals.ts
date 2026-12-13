// The meals of a Rafiq food plan → reminders (step35c, founder 2026-12-09).
//
//   planMeals    reads the plan Rafiq wrote (rafiq_plan.ts layout): day lines
//                "السبت: فطار … · غدا … · عشا …" / "Monday: breakfast … · lunch … · dinner …",
//                month headers "الأسبوع ٢" / "Week 2", or a one-day plan "Breakfast: …".
//   scheduleMeals gives each meal a date: day names → the next such day from the start (week N
//                of a month = 7·(N−1) days later); a day plan → the start day. The start is
//                today before 08:00 in the elder's time zone, tomorrow otherwise.
// The times (09:00 / 14:00 / 20:00) are set by add_meal_reminders on the server.
import { normalise } from './crisis.ts';

export type Slot = 'breakfast' | 'lunch' | 'dinner';
export type PlanMeal = { week: number; weekday: number | null; slot: Slot; title: string };
export type DatedMeal = { date: string; slot: Slot; title: string };

// 0 = Sunday … 6 = Saturday (as Date.getUTCDay)
const DAYS: [RegExp, number][] = [
  [/^(sunday|الاحد|الحد)$/, 0], [/^(monday|الاثنين|الاتنين|التنين)$/, 1], [/^(tuesday|الثلاثاء|التلات|الثلاث|التلاتاء)$/, 2],
  [/^(wednesday|الاربعاء|الاربع|الاربعا)$/, 3], [/^(thursday|الخميس)$/, 4], [/^(friday|الجمعه)$/, 5], [/^(saturday|السبت)$/, 6],
];
const SLOTS: [RegExp, Slot][] = [
  [/^(breakfast|الفطار|فطار|الفطور|فطور)$/, 'breakfast'],
  [/^(lunch|الغدا|غدا|الغداء|غداء)$/, 'lunch'],
  [/^(dinner|supper|العشا|عشا|العشاء|عشاء)$/, 'dinner'],
];
const AR_DIGIT = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

function weekdayOf(word: string): number | null {
  const n = normalise(word).trim();
  for (const [re, d] of DAYS) if (re.test(n)) return d;
  return null;
}
/** "غدا سمك مشوي مع أرز" → lunch, "سمك مشوي مع أرز". */
function slotPart(part: string): { slot: Slot; title: string } | null {
  const m = part.trim().match(/^(\S+)\s*[:：-]?\s*(.+)$/);
  if (!m) return null;
  const n = normalise(m[1]).trim();
  for (const [re, s] of SLOTS) if (re.test(n)) return { slot: s, title: clean(m[2]) };
  return null;
}
function clean(t: string): string {
  return t.replace(/[*_#]/g, '').replace(/\s+/g, ' ').replace(/[.,،؛;]+$/, '').trim().slice(0, 100);
}

export function planMeals(text: string): PlanMeal[] {
  const out: PlanMeal[] = [];
  let week = 1;
  for (const raw of text.split('\n')) {
    const line = raw.trim().replace(/^[-•*]\s*/, '');
    if (!line) continue;
    const head = AR_DIGIT(line).match(/^(?:الأسبوع|الاسبوع|week)\s*(\d)\b/i);
    if (head) { week = Math.min(4, Math.max(1, Number(head[1]))); continue; }
    const colon = line.indexOf(':') >= 0 ? line.indexOf(':') : line.indexOf('：');
    if (colon <= 0) continue;
    const before = line.slice(0, colon).trim();
    const after = line.slice(colon + 1).trim();
    const wd = weekdayOf(before);
    if (wd !== null) {
      for (const p of after.split(/\s*[·•|]\s*|\s+-\s+/)) {
        const s = slotPart(p);
        if (s?.title) out.push({ week, weekday: wd, slot: s.slot, title: s.title });
      }
      continue;
    }
    // a one-day plan: "Breakfast: …" / "الفطار: …"
    const s = slotPart(`${before} ${after}`);
    if (s?.title && !out.some((x) => x.weekday === null && x.slot === s.slot)) out.push({ week: 1, weekday: null, slot: s.slot, title: s.title });
  }
  // a plan with day lines ignores stray "Breakfast:" lines, and the other way round
  return out.some((m) => m.weekday !== null) ? out.filter((m) => m.weekday !== null) : out;
}

/** The elder's local date and weekday now. */
export function localToday(tz: string, now = new Date()): { date: string; weekday: number; hour: number } {
  let zone = tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = 'Africa/Cairo'; }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, weekday: new Date(`${date}T00:00:00Z`).getUTCDay(), hour: Number(parts.hour) };
}
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function scheduleMeals(meals: PlanMeal[], today: { date: string; weekday: number; hour: number }): DatedMeal[] {
  const start = today.hour < 8 ? today.date : addDays(today.date, 1);
  const startWd = new Date(`${start}T00:00:00Z`).getUTCDay();
  const seen = new Set<string>();
  const out: DatedMeal[] = [];
  for (const m of meals) {
    const offset = m.weekday === null ? 0 : ((m.weekday - startWd + 7) % 7) + 7 * (m.week - 1);
    const date = addDays(start, offset);
    const key = `${date}|${m.slot}`;
    if (seen.has(key)) continue;   // one reminder per meal per day
    seen.add(key);
    out.push({ date, slot: m.slot, title: m.title });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || ['breakfast', 'lunch', 'dinner'].indexOf(a.slot) - ['breakfast', 'lunch', 'dinner'].indexOf(b.slot)).slice(0, 120);
}

/** What the reminder's button sends to Rafiq (the app builds the same words). */
export function recipeAsk(meal: string): string {
  return /[؀-ۿ]/.test(meal) ? `وصفة ${meal}` : `${meal} recipe`;
}
/** A recipe question (a longer reply, the food rules). */
export function asksRecipe(text: string): boolean {
  return /\brecipe\b|how (do|can) i (make|cook)/i.test(text) || / (وصفه|طريقه|طريقة) /.test(normalise(text)) || / ازاي (اعمل|اطبخ) /.test(normalise(text));
}
