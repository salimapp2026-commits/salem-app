// "If the elder told Rafiq he ate and the caregiver asks, Rafiq tells them" (Adam, 2026-12-14, step37a).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type FamilyAte, asksAte, asksStopSharing, ateMessages, ateReply, ateSignal, familyAte, hasAteSlot, parseAte, putAte, shareAsk } from '../supabase/functions/_shared/rafiq_ate';
import { relayText } from '../supabase/functions/_shared/rafiq_actions';
import { familyFilter, familyHistory } from '../supabase/functions/_shared/rafiq_family';

const NOW = new Date('2026-12-14T16:00:00Z');   // 18:00 in Cairo

describe('the elder says it', () => {
  it.each(['كلت كشري', 'أكلت الحمد لله', 'اتغديت ملوخية مع حنين', 'لسه ما كلتش', 'ماكلتش حاجة', 'متغدتش لسه', 'كلت كشري، ينفع مع الضغط؟', 'I had my lunch', "I haven't eaten yet", 'خدت الدوا وفطرت'])(
    'said: %s', (t) => expect(ateSignal(t, null)).toBe('said'));
  it.each(['هاكل بعد شوية', 'هو أنا كلت؟', 'عايز آكل كشري', 'آكل إيه النهارده؟', 'كلنا بخير', 'خدت الدوا', 'what should I eat?', 'ايوه'])(
    'not: %s', (t) => expect(ateSignal(t, null)).toBeNull());
  it('a short answer to a relayed «كلت ولا لسه؟» counts; to anything else it does not', () => {
    const relay = relayText('جوري', 'كلت ولا لسه؟', 'ar');
    for (const t of ['ايوه الحمد لله', 'لا لسه', 'فول وطعمية']) expect(ateSignal(t, relay)).toBe('answer');
    expect(ateSignal('ايوه', relayText('جوري', 'نمت كويس؟', 'ar'))).toBeNull();
    expect(ateSignal('هو الجو برد النهارده؟', relay)).toBeNull();
  });
  it('Rafiq\'s own "may I tell them?" is not that question', () => {
    for (const l of ['ar', 'en'] as const) for (const g of ['m', 'f'] as const) expect(ateSignal('شكرا', shareAsk(l, g))).toBeNull();
  });
  it('what is kept: the day, the meal, the food; no medicine, no junk', () => {
    const p = (o: unknown) => parseAte(JSON.stringify(o), NOW);
    expect(p({ meals: [{ day: 'today', slot: 'lunch', ate: true, food: 'ملوخية' }] })).toEqual([{ day: '2026-12-14', slot: 'lunch', ate: true, food: 'ملوخية' }]);
    expect(p({ meals: [{ day: 'yesterday', slot: 'x', ate: true, food: 'حباية الضغط' }] })).toEqual([{ day: '2026-12-13', slot: null, ate: true, food: null }]);
    expect(p({ meals: [{ day: 'today', ate: false, food: 'كشري' }] })[0].food).toBeNull();
    expect(p({ meals: [{ day: 'other', ate: true }, { day: 'today' }] })).toEqual([]);
    expect(parseAte('oops', NOW)).toEqual([]);
    expect(ateMessages('ايوه', 'كلت؟')[1].content).toContain('App asked: كلت؟');
  });
  it.each(['متقولش لأهلي أكلت إيه', 'متقوليش لحد أنا باكل إيه', "don't tell my family what I eat"])('stop: %s', (t) => expect(asksStopSharing(t)).toBe(true));
  it.each(['متقولش كل حاجة لحد', 'قول لأهلي إني كلت', "don't tell me about the weather"])('not stop: %s', (t) => expect(asksStopSharing(t)).toBe(false));
});

describe('the family asks', () => {
  it.each(['ايوا هل هوا كل', 'هو كل ولا لا', 'كل ايه النهارده', 'احمد اتغدى؟', 'كلت امبارح ايه؟', 'هو قال لرفيق انه كل؟', 'did he eat?', 'Has she eaten yet?', 'what did dad have for lunch?', 'Did he have dinner?'])(
    'asks: %s', (t) => expect(asksAte(t)).toBe(true));
  it.each(['ياكل ايه على العشا', 'كل يوم بياخد الدوا الساعة كام', 'هل كل الجرعات اتاخدت', 'كل حاجة تمام؟', 'what should he eat?', 'did he take his medicine?', 'did he have his medicine?', 'قال ايه لرفيق'])(
    'not: %s', (t) => expect(asksAte(t)).toBe(false));

  const M = (o: Partial<{ day: string; slot: string | null; ate: boolean; food: string | null; said_at: string }>) =>
    ({ day: '2026-12-14', slot: null, ate: true, food: null, said_at: '2026-12-14T13:20:00Z', ...o });
  const shared = (...meals: unknown[]) => ({ state: 'shared', meals }) as FamilyAte;
  it('tells what the elder told Rafiq, as their words, with the time', () => {
    expect(ateReply(shared(M({ slot: 'lunch', food: 'كشري' })), 'هو كل؟', 'ar', 'm', NOW)).toBe('النهارده <name> قال لرفيق إنه أكل: الغدا: كشري (15:20).');
    expect(ateReply(shared(M({})), 'did she eat?', 'en', 'f', NOW)).toBe('Today <name> told Rafiq she ate (said at 15:20).');
    expect(ateReply(shared(M({ ate: false })), 'كلت؟', 'ar', 'f', NOW)).toContain('لسه ما أكلتش');
    expect(ateReply(shared(M({ day: '2026-12-13', food: 'سمك' })), 'كل ايه امبارح', 'ar', 'm', NOW)).toContain('امبارح <name> قال لرفيق إنه أكل: سمك');
  });
  it('nothing said today: says so, plus yesterday if there is something', () => {
    expect(ateReply(shared(), 'هو كل؟', 'ar', 'm', NOW)).toContain('ما قالش لرفيق حاجة عن الأكل النهارده');
    expect(ateReply(shared(M({ day: '2026-12-13', food: 'سمك' })), 'هو كل؟', 'ar', 'm', NOW)).toMatch(/النهارده.*امبارح .*سمك/);
  });
  it('not shared, not asked yet and an error all read the same: never "he refused"', async () => {
    const t = ateReply({ state: 'private' }, 'هو كل؟', 'ar', 'm', NOW);
    expect(t).toContain('اسأله كل إيه');
    expect(t).not.toMatch(/رفض|خاص|محتفظ/);
    for (const rpc of [async () => ({ data: { shared: false }, error: null }), async () => ({ data: null, error: { code: '42883' } }), async () => { throw new Error('x'); }]) {
      expect(await familyAte({ rpc }, 'e')).toEqual({ state: 'private' });
    }
  });
  it('filled in once; in the model\'s history only the placeholder', async () => {
    expect(putAte('<ate>. <ate>', 'L')).toBe('L');
    expect(putAte('', 'L')).toBe('L');
    expect(hasAteSlot('< ate >')).toBe(true);
    expect(familyFilter('<ate>', 'هو كل؟', 'ar', 'm').ok).toBe(true);
    const rows = [{ role: 'rafiq', text: 'قال إنه أكل كشري', provider: 'ate', created_at: '2026-12-14T08:00:01Z' }, { role: 'caregiver', text: 'Q', created_at: '2026-12-14T08:00:00Z' }];
    const chain: Record<string, unknown> = { then: (res: (v: unknown) => void) => res({ data: rows, error: null }) };
    for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
    expect((await familyHistory({ from: () => chain }, 'c1', 'e1', 8)).map((m) => m.content)).toEqual(['Q', '<ate>']);
  });
  it('server: caregiver sign-in on one side, the elder\'s yes first on the other', () => {
    const fam = readFileSync('supabase/functions/rafiq-family-chat/index.ts', 'utf8');
    expect(fam).toContain('familyAte(userClient, elder)');
    expect(fam).not.toMatch(/from\('rafiq_(ate|messages)'\)/);
    const el = readFileSync('supabase/functions/rafiq-chat/index.ts', 'utf8');
    expect(el.match(/recordAte\(svc,/g)).toHaveLength(2);   // only after a stored yes, or on this yes
    expect(el).toContain("if (ate && mealsShared === true)");
    expect(el).toContain("act.done === 'share_meals' && act.source");
  });
});
