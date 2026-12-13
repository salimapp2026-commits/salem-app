// Rafiq chat Phase C: what the 30-minute job sends (plan follow-up → ML check-in →
// check-in), its limits, and the gentle mood concern.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROACTIVE, type ElderState, cairo, checkinGender, checkinLang, concernTexts, decide, inQuiet, levelAtLeast, lowMoodDays, mergeProactive,
  mlSupports, proactiveText, shouldConcern,
} from '../supabase/functions/_shared/rafiq_checkin';

// Fri 4 Dec 2026, Cairo = UTC+2 (no summer time in December)
const at = (cairoHHMM: string) => new Date(`2026-12-04T${cairoHHMM}:00+02:00`);
const iso = (cairoHHMM: string, day = '2026-12-04') => new Date(`${day}T${cairoHHMM}:00+02:00`).toISOString();
const cfg = { ...DEFAULT_PROACTIVE, enabled: true };
const base = (o: Partial<ElderState> = {}): ElderState => ({
  sentToday: [], lastProactiveAt: null, lastElderMessageAt: iso('09:00'), openAlert: false, plans: [], score: null, mlSentFor: [], ...o,
});

describe('time + config', () => {
  it('Cairo day and minutes', () => {
    expect(cairo(at('23:30'))).toMatchObject({ day: '2026-12-04', hour: 23, minutes: 23 * 60 + 30 });
    expect(cairo(new Date('2026-12-04T22:30:00Z')).day).toBe('2026-12-05');
  });
  it('quiet hours 22:00–08:00', () => {
    expect(inQuiet(22 * 60, '22:00', '08:00')).toBe(true);
    expect(inQuiet(7 * 60 + 59, '22:00', '08:00')).toBe(true);
    expect(inQuiet(8 * 60, '22:00', '08:00')).toBe(false);
    expect(inQuiet(14 * 60, '22:00', '08:00')).toBe(false);
  });
  it('off by default; never more than 3 a day; a bad level falls back to watch', () => {
    expect(mergeProactive(null).enabled).toBe(false);
    expect(mergeProactive({ max_per_day: 10 }).max_per_day).toBe(3);
    expect(mergeProactive({ ml_min_level: 'panic' }).ml_min_level).toBe('watch');
    expect(mergeProactive({ ml_min_level: 'alert', idle_hours: 'x' })).toMatchObject({ ml_min_level: 'alert', idle_hours: 6 });
  });
  it('levels: watch < alert < urgent', () => {
    expect(levelAtLeast('watch', 'watch')).toBe(true);
    expect(levelAtLeast('normal', 'watch')).toBe(false);
    expect(levelAtLeast('alert', 'urgent')).toBe(false);
    expect(levelAtLeast('urgent', 'alert')).toBe(true);
  });
});

describe('decide', () => {
  const plan = { id: 'p1', activity: 'cook', description: 'ملوخية للعيال', due_at: iso('12:00'), status: 'pending' };
  const score = (level: string, created = iso('07:20')) => ({ scored_for: '2026-12-04', level, learning: false, created_at: created });

  it('plan follow-up 1 h after it was due, not before', () => {
    expect(decide(base({ plans: [plan] }), at('12:30'), cfg).kind).not.toBe('followup');
    expect(decide(base({ plans: [plan] }), at('13:05'), cfg)).toMatchObject({ kind: 'followup', ref: 'p1' });
  });
  it('a plan more than 24 h old is not followed up', () => {
    const old = { ...plan, due_at: iso('10:00', '2026-12-03') };
    expect(decide(base({ plans: [old] }), at('13:00'), cfg).kind).not.toBe('followup');
  });
  it('ML result at watch or higher → one gentle check-in per result', () => {
    expect(decide(base({ score: score('watch') }), at('10:00'), cfg)).toEqual({ kind: 'ml_checkin', ref: '2026-12-04' });
    expect(decide(base({ score: score('urgent') }), at('10:00'), cfg).kind).toBe('ml_checkin');
    expect(decide(base({ score: score('normal') }), at('10:00'), cfg).kind).toBe('none');
    expect(decide(base({ score: score('alert'), mlSentFor: ['2026-12-04'] }), at('10:00'), cfg).kind).toBe('none');
    expect(decide(base({ score: { ...score('alert'), learning: true } }), at('10:00'), cfg).kind).toBe('none');
    expect(decide(base({ score: score('alert', iso('07:00', '2026-12-02')) }), at('10:00'), cfg).kind).toBe('none'); // stale
    expect(decide(base({ score: score('watch') }), at('10:00'), { ...cfg, ml_min_level: 'alert' }).kind).toBe('none');
  });
  it('the ML check-in counts toward 3/day and respects quiet hours', () => {
    const three = ['a', 'b', 'c'].map((r) => ({ kind: 'followup', ref: r, sent_at: iso('08:30') }));
    expect(decide(base({ score: score('alert'), sentToday: three }), at('15:00'), cfg)).toEqual({ kind: 'none', why: 'daily_limit' });
    expect(decide(base({ score: score('alert') }), at('23:00'), cfg)).toEqual({ kind: 'none', why: 'quiet' });
    expect(decide(base({ score: score('alert') }), at('07:30'), cfg)).toEqual({ kind: 'none', why: 'quiet' });
  });
  it('a follow-up comes before the ML check-in', () => {
    expect(decide(base({ plans: [plan], score: score('alert') }), at('13:30'), cfg).kind).toBe('followup');
  });
  it('never during an open SOS / fall, never 2 within 2 h', () => {
    expect(decide(base({ plans: [plan], openAlert: true }), at('14:00'), cfg)).toEqual({ kind: 'none', why: 'open_alert' });
    expect(decide(base({ plans: [plan], lastProactiveAt: iso('13:00') }), at('14:00'), cfg)).toEqual({ kind: 'none', why: 'gap' });
  });
  it('check-in after 6 daytime hours of silence, once a day', () => {
    // silent since last night → counts from 08:00: not at 13:00, yes at 14:00
    const silent = base({ lastElderMessageAt: iso('21:00', '2026-12-03') });
    expect(decide(silent, at('13:00'), cfg).kind).toBe('none');
    expect(decide(silent, at('14:00'), cfg)).toEqual({ kind: 'checkin', ref: '2026-12-04' });
    expect(decide(base({ lastElderMessageAt: iso('10:00') }), at('15:30'), cfg).kind).toBe('none');
    expect(decide(base({ lastElderMessageAt: iso('10:00') }), at('16:00'), cfg).kind).toBe('checkin');
    expect(decide(base({ lastElderMessageAt: null, sentToday: [{ kind: 'checkin', ref: '2026-12-04', sent_at: iso('14:00') }] }), at('18:00'), cfg).kind).toBe('none');
  });
});

describe('texts', () => {
  const NO = /اكتئاب|depress|diagnos|تشخيص|\d|[٠-٩]|قلب|نبض|heart|pulse|حرارة|temperature/i;
  it('ML check-in: gentle, gendered, no numbers, no reading, no diagnosis', () => {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const m = proactiveText({ kind: 'ml_checkin', ref: 'x' }, 'ar', 'm', seed);
      const f = proactiveText({ kind: 'ml_checkin', ref: 'x' }, 'ar', 'f', seed);
      const e = proactiveText({ kind: 'ml_checkin', ref: 'x' }, 'en', null, seed);
      for (const t of [m, f, e]) expect(t).not.toMatch(NO);
      expect(m).toContain('يا حاج');
      expect(f).toContain('يا حاجة');
    }
  });
  it('plan follow-up uses the plan, by activity and gender', () => {
    const d = { kind: 'followup' as const, ref: 'p', plan: { id: 'p', activity: 'cook', description: 'الملوخية' } };
    expect(proactiveText(d, 'ar', 'm', 's')).toBe('عملت الملوخية؟ طلعت حلوة؟ 😄');
    expect(proactiveText(d, 'ar', 'f', 's')).toBe('عملتي الملوخية؟ طلعت حلوة؟ 😄');
    expect(proactiveText({ ...d, plan: { ...d.plan, activity: 'walk' } }, 'ar', null, 's')).toContain('اتمشيت');
  });
  it('unknown gender = masculine check-in', () => {
    expect(proactiveText({ kind: 'checkin', ref: 'x' }, 'ar', null, 'a')).toMatch(/يا حاج(?!ة)/);
  });
});

describe('mood concern', () => {
  const rows = (scores: number[]) => scores.map((s, i) => ({ day: `2026-12-0${i + 1}`, score: s }));
  it('low on 4 of 7 days → concern once, then not again for 14 days', () => {
    const low = lowMoodDays(rows([-2, -1, 0, -1, 1, -2, 0]), '2026-12-01', cfg);
    expect(low).toEqual(['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-06']);
    expect(shouldConcern(low.length, false, null, at('19:00'), cfg)).toBe(true);
    expect(shouldConcern(low.length, false, iso('19:00', '2026-11-25'), at('19:00'), cfg)).toBe(false);
    expect(shouldConcern(low.length, false, iso('19:00', '2026-11-19'), at('19:00'), cfg)).toBe(true);
  });
  it('3 low days need a Rafiq ML activity / sleep drop', () => {
    expect(shouldConcern(3, false, null, at('19:00'), cfg)).toBe(false);
    expect(shouldConcern(3, true, null, at('19:00'), cfg)).toBe(true);
    expect(mlSupports([{ code: 'activity_down' }])).toBe(true);
    expect(mlSupports([{ code: 'x', params: { part: 'move_night' } }])).toBe(true);
    expect(mlSupports([{ code: 'resting_hr_up', params: { part: 'hr_night' } }])).toBe(false);
  });
  it('a day is low by its average', () => {
    expect(lowMoodDays([{ day: '2026-12-01', score: -2 }, { day: '2026-12-01', score: 2 }], '2026-12-01', cfg)).toEqual([]);
  });
  it('the founder\'s wording, gendered, never a diagnosis word', () => {
    const m = concernTexts('Ahmed Ali', 'm'), f = concernTexts('Samia', 'f');
    expect(m.ar.body).toContain('مزاجه مش أحسن حاجة');
    expect(m.ar.body).toContain('ده مش تشخيص');
    expect(f.ar.body).toContain('مزاجها');
    for (const t of [m.ar.body, m.en.body, f.ar.body, f.en.body]) expect(t).not.toMatch(/اكتئاب|depress/i);
  });
});

describe('check-in language + gender come from the profile', () => {
  it('English only for an English profile; everything else Arabic', () => {
    expect(checkinLang('en')).toBe('en');
    expect(checkinLang('en-US')).toBe('en');
    for (const l of ['ar', 'ar-EG', null, undefined, '', 'fr']) expect(checkinLang(l)).toBe('ar');
  });
  it('Arabic profile: Arabic in the right gender (unknown = masculine)', () => {
    const d = { kind: 'ml_checkin' as const, ref: 'x' };
    expect(proactiveText(d, checkinLang('ar'), checkinGender('male'), 's')).toMatch(/يا حاج(?!ة)/);
    expect(proactiveText(d, checkinLang('ar'), checkinGender('female'), 's')).toContain('يا حاجة');
    expect(proactiveText(d, checkinLang(null), checkinGender(null), 's')).toMatch(/يا حاج(?!ة)/);
    expect(proactiveText(d, checkinLang('en'), checkinGender('male'), 's')).not.toMatch(/[\u0600-\u06FF]/);
  });
});

describe('follow-up never mixes languages (live 2026-12-08)', () => {
  const fu = (activity: string, description: string) => ({ kind: 'followup' as const, ref: 'p1', plan: { id: 'p1', activity, description } });
  it('Arabic chat, English plan words → a plain Arabic word', () => {
    const t = proactiveText(fu('cook', 'molokhia for the kids'), 'ar', 'm', 's');
    expect(t).toBe('عملت الأكل؟ طلعت حلوة؟ 😄');
    expect(proactiveText(fu('other', 'call the bank'), 'ar', 'f', 's')).toBe('عملتي اللي قلتي عليه؟ 😊');
  });
  it('English chat, Arabic plan words → "the food" / no brackets', () => {
    expect(proactiveText(fu('cook', 'ملوخية للعيال'), 'en', 'm', 's')).toBe('Did you make the food? How did it turn out? 😄');
    expect(proactiveText(fu('other', 'أكلم البنك'), 'en', 'm', 's')).toBe('Did you get to do it? 😊');
  });
  it('same language keeps the words', () => {
    expect(proactiveText(fu('cook', 'ملوخية'), 'ar', 'm', 's')).toBe('عملت ملوخية؟ طلعت حلوة؟ 😄');
  });
});
