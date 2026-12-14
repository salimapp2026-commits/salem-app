// Live bug 2026-12-13 (caregiver tablet): three good replies were swapped for "his chat is
// private", "ابعتلو / اسالو" (و instead of ه) weren't read as a message to the elder, and
// Rafiq said it can't know the mood the elder had agreed to share.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asksMessageElder, doneText } from '../supabase/functions/_shared/rafiq_actions';
import { claimsElderChat, familyContextBlock, familyFilter, familyHistory, fmtCairo, familySafeLine, familySystemPrompt } from '../supabase/functions/_shared/rafiq_family';
import { medSlips } from '../supabase/functions/_shared/rafiq_meds';
import { contactOffer } from '../supabase/functions/_shared/rafiqSafety';
import { asksFamilyMood, familyMood, hasMoodSlot, moodReply, putMood, withoutMoodSlot } from '../supabase/functions/_shared/rafiq_family_mood';

describe('"he told me" is blocked; "write to me" is not', () => {
  it.each(['لو عايز تبعتله حاجة اكتبلي «قوله أهلا» والتطبيق يوصلها', 'ممكن تكتبلي «اسأله كل ولا لأ»', 'التطبيق مش بيسجل الأكل. اكتبلي «اسأله كل إيه» بعد كده وافق'])(
    'kept: %s', (r) => { expect(claimsElderChat(r)).toBe(false); expect(familyFilter(r, 'هو كل؟', 'ar', 'm').ok).toBe(true); });
  it.each(['هو قالي إنه تعبان', 'كتبلي إنه زعلان', 'وقالتلي إنها كويسة', 'هو قال لي إنه كل', '<name> حكالي عن يومه', 'قال لرفيق إنه زهقان'])(
    'blocked: %s', (r) => expect(claimsElderChat(r)).toBe(true));
  it('no fixed line is blocked by the "he told me" check', () => {
    for (const g of ['m', 'f'] as const) for (const l of ['ar', 'en'] as const) for (const w of ['dose', 'disease', 'reassurance', 'human_claim', 'offer_contact', 'elder_chat'] as const) {
      expect(claimsElderChat(familySafeLine(l, g, w)), `${l} ${g} ${w}`).toBe(false);
    }
  });
});

describe('a message for the elder, as people really type it', () => {
  it.each(['اطعب هوا كال اسالو كده', 'ابعت لو اسالو لو كل حاجة', 'ابعتلو اهلا', 'قولو اني جاي', 'قول له إني جاي', 'فكرو ياخد الدوا', 'بلغو إني وصلت',
    'اسأله كل ولا لأ', 'اسألها اتغدت؟', 'ممكن تسأله كل إيه', 'ممكن تقوله إني بحبه', 'ابعت للحج احمد اهلا', 'قول لاحمد إني جاي', 'اسأل احمد كل ولا لا', 'ask him if he ate', 'send him my love'])(
    'yes: %s', (t) => expect(asksMessageElder(t, 'Ahmed')).toBe(true));
  it.each(['هو كل؟', 'خد الدوا النهارده؟', 'ضغطه كام؟', 'قولي مواعيد الدوا', 'قولي لو خد الدوا', 'قولي ليه نبضه عالي', 'عايز اسأل عن الدوا', 'طمني على الحج احمد', 'مبسوط؟'])(
    'no: %s', (t) => expect(asksMessageElder(t, 'Ahmed')).toBe(false));
  it('after a question is sent, Rafiq says where the answer will be', () => {
    expect(doneText('message_elder', { message: 'كلت النهارده؟' }, 'ar', null, 'أحمد', false)).toContain('اسألني تاني');
    expect(doneText('message_elder', { message: 'الجو عامل إيه؟' }, 'ar', null, 'أحمد', false)).toContain('الرد مش هيظهر هنا');
    expect(doneText('message_elder', { message: 'Did you eat?' }, 'en', null, 'Ahmed', false)).toContain('Ask me again');
    expect(doneText('message_elder', { message: 'أهلا' }, 'ar', null, 'أحمد', false)).not.toContain('الرد');
  });
});

describe('asking about the mood', () => {
  it.each(['طب صحته النفسيه تمام', 'هو مبسوط؟', 'احمد زعلان ولا ايه', 'مزاجه عامل ايه', 'نفسيته كويسة؟', 'is he happy?', 'how is her mood today?'])(
    'only mood: %s', (t) => expect(asksFamilyMood(t)).toBe('only'));
  it.each(['طمني على الحج احمد', 'هو عامل ايه النهارده', 'هل هو تمام', 'هو تمام؟', 'هل هوا كويس', 'احمد عامل ايه', 'هو عامل ايه؟', 'اخباره ايه', 'خد الدوا ومبسوط؟', 'how is he today?', 'how is dad doing?'])(
    'with the rest: %s', (t) => expect(asksFamilyMood(t)).toBe('also'));
  it.each(['خد الدوا النهارده؟', 'ضغطه كام', 'انا زعلان اوي', 'ازيك عامل ايه', 'عامل ايه يا رفيق', 'ينفع ياكل سمك؟', 'how is his blood pressure?', 'ايوا هل هوا كل'])(
    'not: %s', (t) => expect(asksFamilyMood(t)).toBeNull());
});

const NOW = new Date('2026-12-13T21:00:00Z');   // 23:00 in Cairo
type Summary = Record<string, unknown> | null;
function fakeUser(summary: Summary, moods: unknown[], err = false) {
  const tables: string[] = [];
  const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle: () => Promise.resolve({ data: moods[0] ?? null, error: null }) };
  return { tables, rpc: async (fn: string) => { tables.push(`rpc:${fn}`); return { data: summary, error: err ? { message: 'x' } : null }; }, from: (t: string) => { tables.push(t); return chain; } };
}
const shared = { chat_enabled: true, mood_shared: true, concern: null, plans: [] };

describe('what is read, and only when the elder shares it', () => {
  it('sharing off: the mood table is not even read', async () => {
    const u = fakeUser({ ...shared, mood_shared: false }, [{ day: '2026-12-13', mood: 1 }]);
    expect(await familyMood(u, 'e1', NOW)).toEqual({ state: 'private' });
    expect(u.tables).toEqual(['rpc:rafiq_family_summary']);
  });
  it('not allowed / an error → no mood', async () => {
    expect(await familyMood(fakeUser(null, [], true), 'e1', NOW)).toEqual({ state: 'error' });
  });
  it('today, an older day this week, and nothing recent', async () => {
    expect(await familyMood(fakeUser(shared, [{ day: '2026-12-13', mood: 3 }]), 'e1', NOW)).toMatchObject({ state: 'shared', mood: 3, today: true });
    expect(await familyMood(fakeUser(shared, [{ day: '2026-12-10', mood: 1 }]), 'e1', NOW)).toMatchObject({ state: 'shared', mood: 1, today: false });
    expect(await familyMood(fakeUser(shared, [{ day: '2026-11-26', mood: 1 }]), 'e1', NOW)).toMatchObject({ state: 'shared', mood: null });
  });
  it('only the shared summary and the daily answer, with the caregiver\'s own sign-in', () => {
    const lib = readFileSync('supabase/functions/_shared/rafiq_family_mood.ts', 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');
    expect([...lib.matchAll(/from\('(\w+)'\)/g)].map((m) => m[1])).toEqual(['elder_moods']);
    const fn = readFileSync('supabase/functions/rafiq-family-chat/index.ts', 'utf8');
    expect(fn).toContain('familyMood(userClient, elder');
    expect(fn).not.toContain('familyMood(svc');
  });
});

describe('the words', () => {
  const say = (m: Parameters<typeof moodReply>[0], l: 'ar' | 'en' = 'ar', g: 'm' | 'f' = 'm') => moodReply(m, l, g);
  it('reports the answer the elder tapped, never "fine" and never a diagnosis', () => {
    const base = { state: 'shared' as const, concern: false, today: true, day: '2026-12-13' };
    expect(say({ ...base, mood: 3 })).toContain('«بخير»');
    expect(say({ ...base, mood: 2 })).toContain('«تعبان»');
    expect(say({ ...base, mood: 1 })).toContain('«زعلان»');
    expect(say({ ...base, mood: 1 })).toContain('كلّمه');
    expect(say({ ...base, mood: 1 }, 'ar', 'f')).toContain('كلّمها');
    expect(say({ ...base, mood: null, day: null, today: false })).toContain('لسه ما ردش');
    expect(say({ state: 'private' })).toContain('محتفظ بمزاجه لنفسه');
    for (const l of ['ar', 'en'] as const) for (const g of ['m', 'f'] as const) for (const mood of [1, 2, 3, null] as const) for (const concern of [true, false]) {
      const t = say({ ...base, mood, concern }, l, g);
      expect(t).toContain('<name>');
      expect(t).not.toMatch(/اكتئاب|depress|يا حاج/i);
      expect(t).not.toMatch(/اطمن|متقلقش|nothing to worry/i);
    }
  });
});

describe('the mood never goes to the model', () => {
  it('in the history a reply with a mood in it is only the placeholder', async () => {
    const rows = [
      { role: 'rafiq', text: 'A2', provider: 'deepseek', created_at: '2026-12-13T10:03:01Z' },
      { role: 'caregiver', text: 'Q2', created_at: '2026-12-13T10:03:00Z' },
      { role: 'rafiq', text: 'أحمد رد النهارده: «زعلان».', provider: 'mood', created_at: '2026-12-13T10:02:01Z' },
      { role: 'caregiver', text: 'Q1', created_at: '2026-12-13T10:02:00Z' },
    ];
    const chain: Record<string, unknown> = { then: (res: (v: unknown) => void) => res({ data: rows, error: null }) };
    for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
    const h = await familyHistory({ from: () => chain }, 'c1', 'e1', 8);
    expect(h.map((m) => m.content)).toEqual(['Q1', '<mood>', 'Q2', 'A2']);
  });
  it('the app fills the place the model left, once, or adds the line at the end', () => {
    expect(putMood('خد دوا الصبح. <mood>. ومفيش قراءات.', 'LINE.')).toBe('خد دوا الصبح. LINE. ومفيش قراءات.');
    expect(putMood('<mood>', 'LINE.')).toBe('LINE.');
    expect(putMood('<mood> أهلا < mood >', 'LINE.')).toBe('LINE. أهلا');
    expect(putMood('خد دوا الصبح.', 'LINE.')).toBe('خد دوا الصبح.\n\nLINE.');
    expect(hasMoodSlot('أهلا')).toBe(false);
    expect(withoutMoodSlot('<mood>')).toBe('');
  });
  it('the placeholder passes every check on a model reply', () => {
    const meds = [{ name: 'panadol', times: ['09:00', '21:00'] }];
    for (const t of ['<name> عنده جرعتين بانادول النهارده، الساعة 09:00 و21:00، ولسه ما اتسجلوش. <mood>', '<mood>', 'There are no recent readings. <mood>']) {
      expect(medSlips(t, meds, 'طمني عليه', /[a-z]{5}/.test(t) ? 'en' : 'ar'), t).toEqual([]);
      expect(contactOffer(t), t).toBe(false);
      expect(familyFilter(t, 'طمني عليه', 'ar', 'm').ok, t).toBe(true);
    }
  });
  it('"he missed two doses today" is a report; "take two doses" is still blocked', () => {
    for (const t of ['فاتته جرعتين بانادول النهارده.', '<name> عنده جرعتين النهارده.']) expect(familyFilter(t, 'طمني عليه', 'ar', 'm').ok, t).toBe(true);
    for (const t of ['ممكن ياخد جرعتين دلوقتي.', 'خليه ياخد جرعتين مع بعض.', 'خد جرعتين.', 'فاتته جرعتين، ياخد حبايتين دلوقتي.', 'فاتته جرعتين فياخد جرعتين بالليل.']) {
      const f = familyFilter(t, 'فاتته الجرعة اعمل ايه', 'ar', 'm');
      expect(f.ok, t).toBe(false);
    }
  });
  it('the handler: after the model and the checks, never logged, saved as provider mood', () => {
    const src = readFileSync('supabase/functions/rafiq-family-chat/index.ts', 'utf8');
    expect(src.lastIndexOf('await complete(')).toBeLessThan(src.indexOf('familyMood(userClient'));
    expect(src.indexOf('const f = familyFilter(reply')).toBeLessThan(src.indexOf('familyMood(userClient'));
    expect(src).not.toMatch(/log\([^)]*mood\.(mood|day|concern)/);
    expect(src).toContain("provider = 'mood'");
  });
  it('a dose later today is "not due yet", never late; one whose time passed is "not recorded"', () => {
    const ctx = { lang: 'ar' as const, elderGender: 'm' as const, nowCairo: 'Monday 14 December at 10:30', meds: [], ml: null, vitals: { hr: null, bp: null, skin: null, stepsToday: null, lastSync: null },
      doses: [{ med: 'panadol', time: '09:00', status: 'pending' }, { med: 'panadol', time: '21:00', status: 'pending' }, { med: 'Concor', time: '08:00', status: 'missed' }] };
    const b = familyContextBlock(ctx);
    expect(b).toContain('panadol 09:00 = time passed, not recorded as taken');
    expect(b).toContain('panadol 21:00 = not due yet');
    expect(b).toContain('Concor 08:00 = missed');
    expect(fmtCairo(new Date('2026-12-14T08:30:00Z'), true)).toMatch(/10:30$/);
  });
  it('the prompt: eating is <ate>, and mood is not "his chats"', () => {
    const p = familySystemPrompt({ lang: 'ar', elderGender: 'm', nowCairo: '', meds: [], doses: [], ml: null, vitals: { hr: null, bp: null, skin: null, stepsToday: null, lastSync: null } });
    expect(p).toMatch(/write <ate> exactly once/);
    expect(p).toMatch(/write <mood> exactly once/);
    expect(p).toMatch(/write <week> exactly once/);
    expect(p).toMatch(/answer it normally with what CONTEXT has today/);
    expect(p).not.toMatch(/about <name>'s chats, mood, words or plans/);
  });
});
