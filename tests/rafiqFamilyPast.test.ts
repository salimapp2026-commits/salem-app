// "If the user asks about the whole week, it answers" (Adam, 2026-12-14).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { familyHistory } from '../supabase/functions/_shared/rafiq_family';
import { asksPast, familyPast, pastReport, pastSpan, putPast } from '../supabase/functions/_shared/rafiq_family_past';

const NOW = new Date('2026-12-14T08:00:00Z');   // Monday 10:00 in Cairo
const ev = (at: string, status: string) => ({ scheduled_at: at, status, reminders: { title: 'x', medications: { name: 'panadol' } } });
const SEED: Record<string, unknown[]> = {
  reminder_events: [
    ev('2026-12-07T07:00:00Z', 'done'),                                             // 8 days ago: out
    ev('2026-12-08T07:00:00Z', 'done'), ev('2026-12-08T19:00:00Z', 'missed'),
    ev('2026-12-13T07:00:00Z', 'done'), ev('2026-12-13T22:30:00Z', 'missed'),       // 00:30 on the 14th in Cairo
    ev('2026-12-14T07:00:00Z', 'pending'), ev('2026-12-14T19:00:00Z', 'pending'),   // tonight: not due
  ],
  heart_rate: [{ value_numeric: 61 }, { value_numeric: 75 }, { value_numeric: 82 }],
  steps: [{ value_numeric: 1500, captured_at: '2026-12-12T10:00:00Z' }, { value_numeric: 500, captured_at: '2026-12-12T11:00:00Z' }, { value_numeric: 3000, captured_at: '2026-12-13T10:00:00Z' }],
  blood_pressure: [{ value_systolic: 130, value_diastolic: 80, captured_at: '2026-12-13T10:00:00Z' }],
  elder_moods: [{ day: '2026-12-12', mood: 1 }, { day: '2026-12-13', mood: 3 }],
};
function user(shared = true, seed = SEED) {
  const tables: string[] = [];
  return {
    tables,
    rpc: async () => ({ data: { chat_enabled: true, mood_shared: shared, concern: null }, error: null }),
    from(t: string) {
      tables.push(t);
      let key = t; let single = false; let desc = false; let one = false;
      const c: Record<string, unknown> = { then: (res: (v: unknown) => void) => res({ data: single ? (seed[key] ?? [])[0] ?? null : seed[key] ?? [], error: null }) };
      for (const k of ['select', 'gte', 'lte', 'gt', 'range']) c[k] = () => c;
      c.then = (res: (v: unknown) => void) => { const rows = desc ? [...(seed[key] ?? [])].reverse() : seed[key] ?? []; res({ data: single ? rows[0] ?? null : one ? rows.slice(0, 1) : rows, error: null }); };
      c.order = (_: string, o?: { ascending?: boolean }) => { desc = t === 'vitals' && o?.ascending === false; return c; };
      c.limit = (n: number) => { one = n === 1; return c; };
      c.eq = (k: string, v: unknown) => { if (t === 'vitals' && k === 'kind') key = String(v); return c; };
      c.maybeSingle = () => { single = true; return c; };
      return c;
    },
  };
}

describe('asking about past days', () => {
  it.each(['عامل ايه الاسبوع ده كله', 'خد الدوا الاسبوع اللي فات؟', 'الأسبوع ده؟', 'طمني عليه الايام اللي فاتت', 'عايز تقرير اسبوع', 'how was his week this week?', 'did he take his pills last week?'])(
    'week: %s', (t) => expect(asksPast(t)).toBe('week'));
  it.each(['خد الدوا امبارح؟', 'كان مبسوط امبارح؟', 'did he take it yesterday?'])('yesterday: %s', (t) => expect(asksPast(t)).toBe('yesterday'));
  it.each(['خد الدوا النهارده؟', 'هو مبسوط؟', 'عندي سفر الاسبوع الجاي', 'رحتله امبارح وقعدنا سوا شوية حلوين', 'هزوره بكره'])('not: %s', (t) => expect(asksPast(t)).toBeNull());
  it('the model\'s own slot decides first', () => {
    expect(pastSpan('<week>', 'خد الدوا امبارح؟')).toBe('week');
    expect(pastSpan('أهلا', 'هو مبسوط؟')).toBeNull();
  });
});

describe('the report', () => {
  it('counts by Cairo day, leaves out doses not due yet and days before the week', async () => {
    const p = (await familyPast(user(), 'e1', 'week', NOW))!;
    expect(p.days.map((d) => d.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']);
    expect(p.days.reduce((s, d) => s + d.due, 0)).toBe(5);
    expect(p.days.reduce((s, d) => s + d.done, 0)).toBe(2);
    expect(p.days.at(-1)).toMatchObject({ due: 2, done: 0 });
    const t = pastReport(p, 'week', 'ar', 'm');
    expect(t).toContain('آخر 7 أيام');
    expect(t).toContain('خد 2 من 5 جرعة');
    expect(t).toContain('النبض بين 61 و82');
    expect(t).toContain('130/80');
    expect(t).toContain('2500 خطوة');
    expect(t).toContain('«زعلان»');
    expect(pastReport(p, 'week', 'en', 'f')).toContain('2 of 5 doses recorded as taken');
  });
  it('yesterday: each dose', async () => {
    const t = pastReport(await familyPast(user(), 'e1', 'yesterday', NOW), 'yesterday', 'ar', 'm');
    expect(t).toContain('امبارح، ');
    expect(t).toContain('panadol 09:00 خدها');
    expect(t).not.toContain('00:30');
  });
  it('mood not shared: none of it, only "private"', async () => {
    const u = user(false);
    const p = (await familyPast(u, 'e1', 'week', NOW))!;
    expect(p.moods).toBeNull();
    expect(u.tables).not.toContain('elder_moods');
    const t = pastReport(p, 'week', 'ar', 'f');
    expect(t).toContain('محتفظة بيه لنفسها');
    expect(t).not.toMatch(/زعلان|بخير|تعبان/);
  });
  it('nothing recorded: says so, never "he didn\'t take it", never a diagnosis or "fine"', async () => {
    const seed = { reminder_events: [ev('2026-12-12T07:00:00Z', 'missed'), ev('2026-12-13T07:00:00Z', 'missed')] };
    for (const l of ['ar', 'en'] as const) for (const g of ['m', 'f'] as const) for (const s of ['week', 'yesterday'] as const) {
      const t = pastReport(await familyPast(user(true, seed), 'e1', s, NOW), s, l, g);
      expect(t).toMatch(/ومسجلتش|ومسجلش|without recording/);
      expect(t).toMatch(/مفيش قراءات|none recorded/);
      expect(t).not.toMatch(/مخدش|ما خدتش|didn't take|اكتئاب|depress|متقلقش|يا حاج/i);
    }
    expect(pastReport(null, 'week', 'ar', 'm')).toContain('جرّب تاني');
  });
});

describe('filling it in', () => {
  it('once, on its own lines, or at the end; the mood slot goes (the report has it)', () => {
    expect(putPast('ده ملخص الأسبوع: <week> <mood>', 'week', 'R1\nR2')).toBe('ده ملخص الأسبوع:\nR1\nR2');
    expect(putPast('<yesterday>.', 'yesterday', 'R')).toBe('R');
    expect(putPast('أهلا', 'week', 'R')).toBe('أهلا\n\nR');
    expect(putPast('', 'week', 'R')).toBe('R');
  });
  it('in the model\'s history it is only the placeholder', async () => {
    const rows = [{ role: 'rafiq', text: 'آخر 7 أيام: 2 من 5', provider: 'week', created_at: '2026-12-14T08:00:01Z' }, { role: 'caregiver', text: 'Q', created_at: '2026-12-14T08:00:00Z' }];
    const chain: Record<string, unknown> = { then: (res: (v: unknown) => void) => res({ data: rows, error: null }) };
    for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
    expect((await familyHistory({ from: () => chain }, 'c1', 'e1', 8)).map((m) => m.content)).toEqual(['Q', '<week>']);
  });
  it('read with the caregiver\'s own sign-in, never the elder\'s chat', () => {
    const fn = readFileSync('supabase/functions/rafiq-family-chat/index.ts', 'utf8');
    expect(fn).toContain('familyPast(userClient, elder, span)');
    expect(fn).not.toContain('familyPast(svc');
    const lib = readFileSync('supabase/functions/_shared/rafiq_family_past.ts', 'utf8');
    expect([...new Set([...lib.matchAll(/from\('(\w+)'\)/g)].map((m) => m[1]))].sort()).toEqual(['elder_moods', 'reminder_events', 'vitals']);
  });
});
