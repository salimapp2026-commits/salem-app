// Rafiq's actions (step34e, founder 2026-12-07): the elder adds a medicine by talking
// (dose + times asked first, read back, yes), the caregiver is told; the elder sends a
// circle member a message; a caregiver sends the elder a message in Rafiq. Nothing happens
// without a yes, names never reach the model, the medicine is added with the ELDER's own
// sign-in, and the words are not kept once the action is over.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type Contact, askText, asksAddMedicine, asksMessageElder, asksMessageMember, maskContacts, nextAsk, normTimes, parseAction, unmaskContacts, withoutActions, yesNo, chronological,
} from '../supabase/functions/_shared/rafiq_actions';
import { type ActionDeps, elderAction, offerShareMeals, familyAction, replyLang, offerCondition, offerMeals } from '../supabase/functions/_shared/rafiq_actions_run';
import { contactOffer, safeFallback } from '../supabase/functions/_shared/rafiqSafety';
import { familySafeLine } from '../supabase/functions/_shared/rafiq_family';

const ELDER = 'e1';
const HANEEN: Contact = { user_id: 'u-haneen', name: 'Haneen', relation: 'primary_caretaker' };
const MONA: Contact = { user_id: 'u-mona', name: 'Mona', relation: 'family' };
const DOC: Contact = { user_id: 'u-doc', name: 'Samir', relation: 'doctor' };

describe('triggers', () => {
  it('spots "add a medicine" in Arabic and English, not questions about one', () => {
    for (const t of ['ضيف دوا كونكور', 'سجللي علاج جديد', 'الدكتور كتبلي دوا للضغط', 'حطلي حباية الكوليسترول', 'عايز أضيف دوا', 'ممكن تضيفلي دوا الضغط', 'عايزة أسجّل علاج',
      'Add my cholesterol medicine', 'please add a new pill', 'The doctor gave me a new medicine']) {
      expect(asksAddMedicine(t), t).toBe(true);
    }
    for (const t of ['ميعاد الدوا امتى؟', 'What time is my medicine?', 'خدت الدوا', 'Can I take two Concor pills?']) {
      expect(asksAddMedicine(t), t).toBe(false);
    }
  });
  it('spots "tell <someone in my circle>" only with a name or a relation', () => {
    const c = [HANEEN, MONA];
    for (const t of ['قول لحنين إنها وحشتني', 'Tell Haneen I miss her', 'tell my daughter I am fine', 'ابعت لبنتي إني كويس']) {
      expect(asksMessageMember(t.replace('حنين', 'Haneen'), c), t).toBe(true);
    }
    for (const t of ['tell me about my pills', 'قولي مواعيد الدوا', 'How are you?']) expect(asksMessageMember(t, c), t).toBe(false);
  });
  it('an Arabic-typed name for a Latin profile name still counts (the chips pick who)', () => {
    const c = [HANEEN, MONA];
    for (const t of ['قول لحنين إنها وحشتني', 'ممكن تقول لحنين إني كويس', 'ابعت رسالة لمنى', 'سلملي على حنين', 'عايز أبعت لبنتي']) {
      expect(asksMessageMember(t, c), t).toBe(true);
    }
  });
  it('spots a caregiver asking to pass something to the elder', () => {
    for (const t of ['remind him to take his medicine', 'tell dad I love him', 'فكّره ياخد الدوا', 'قوله إني جاي بكرة', 'tell Ahmed I called']) {
      expect(asksMessageElder(t, 'Ahmed'), t).toBe(true);
    }
    for (const t of ['did he take his medicine today?', 'what was his heart rate?']) expect(asksMessageElder(t, 'Ahmed'), t).toBe(false);
  });
});

describe('yes / no', () => {
  it('a short yes or no; a change is neither', () => {
    for (const t of ['yes', 'Yes please', 'ok', 'أيوه', 'تمام', 'ماشي', 'ايوه ابعتها']) expect(yesNo(t), t).toBe('yes');
    for (const t of ['no', 'cancel', 'لا', 'لأ', 'بلاش']) expect(yesNo(t), t).toBe('no');
    for (const t of ['yes but at 10', 'ايوه بس خليها ١٠', 'لا خليها الساعة 10', 'ايه؟', 'what?', 'yes, I take it at 9 every morning with breakfast always']) {
      expect(yesNo(t), t).toBe('other');
    }
  });
});

describe('reading the model\'s JSON', () => {
  it('keeps only known intents, clock times and placeholders', () => {
    const e = parseAction('{"intent":"add_medicine","name":"Concor","dose":"5 mg","times":["9:00","21:00","after breakfast","21:00"],"to":"Haneen"}', ['add_medicine', 'message_member']);
    expect(e).toMatchObject({ intent: 'add_medicine', name: 'Concor', dose: '5 mg', times: ['09:00', '21:00'], to: null });
    expect(parseAction('{"intent":"delete_everything"}', ['add_medicine']).intent).toBe('none');
    expect(parseAction('not json', ['add_medicine']).intent).toBe('none');
    expect(parseAction('{"intent":"message_member","to":"<c2>","message":"hi"}', ['message_member']).to).toBe('<c2>');
    expect(normTimes(['25:00', 'x', '7:5'])).toBeNull();
  });
  it('names become placeholders and come back after', () => {
    const c = [HANEEN, MONA];
    expect(maskContacts('Tell Haneen and Mona that Ahmed is fine', c, 'Ahmed')).toBe('Tell <c1> and <c2> that <name> is fine');
    expect(unmaskContacts('<c2>, <name> says hi', c, 'Ahmed')).toBe('Mona, Ahmed says hi');
  });
});

describe('what Rafiq asks', () => {
  it('name → dose → times → read back, never a dose of its own', () => {
    expect(nextAsk('add_medicine', {})).toBe('name');
    expect(nextAsk('add_medicine', { name: 'Concor' })).toBe('dose');
    expect(nextAsk('add_medicine', { name: 'Concor', dose: '5 mg' })).toBe('times');
    expect(nextAsk('add_medicine', { name: 'Concor', dose: '5 mg', times: ['09:00'] })).toBe('confirm');
    const r = askText('add_medicine', { name: 'Concor', dose: '5 mg', times: ['09:00', '21:00'] }, 'en', 'm', []);
    expect(r.confirm).toBe(true);
    expect(r.text).toContain('Concor — 5 mg');
    expect(r.text).toContain('9:00 in the morning and 9:00 at night');
    const ar = askText('add_medicine', { name: 'كونكور' }, 'ar', 'f', []);
    expect(ar.text).toContain('بتاخدي');
    expect(ar.text).toContain('زي ما الدكتور كتب');
  });
  it('the action replies pass the contact-offer check they skip (none promises on the model\'s behalf)', () => {
    // These are fixed, but the fallback lines that point to them must not read as offers.
    expect(contactOffer(safeFallback('ar', 'm', false, 'offer_contact'))).toBe(false);
    expect(contactOffer(safeFallback('en', null, false, 'offer_contact'))).toBe(false);
    expect(familySafeLine('en', 'f', 'offer_contact')).toContain('tell her');
  });
});

// ── The runner, against a small in-memory database ─────────────────────────────

type Row = Record<string, unknown>;
function memDb() {
  const tables: Record<string, Row[]> = { rafiq_actions: [], rafiq_messages: [], messages: [] };
  const rpcs: { fn: string; args: unknown }[] = [];
  let seq = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = (table: string): any => {
    const filters: ((r: Row) => boolean)[] = [];
    let op: 'select' | 'update' | 'insert' = 'select';
    let returning = false;
    let inserted: Row[] = [];
    let patch: Row = {};
    let single = false;
    let head = false;
    const rows = () => (tables[table] ??= []).filter((r) => filters.every((f) => f(r)));
    const chain = {
      select(_c?: string, o?: { head?: boolean }) { if (o?.head) head = true; if (op !== 'select') returning = true; return chain; },
      insert(v: Row | Row[]) {
        inserted = (Array.isArray(v) ? v : [v]).map((r) => ({ id: `id${++seq}`, status: 'open', created_at: new Date().toISOString(), ...r }));
        (tables[table] ??= []).push(...inserted);
        op = 'insert'; return chain;
      },
      update(v: Row) { op = 'update'; patch = v; return chain; },
      eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return chain; },
      in(k: string, v: unknown[]) { filters.push((r) => v.includes(r[k])); return chain; },
      gte(k: string, v: string) { filters.push((r) => String(r[k]) >= v); return chain; },
      order() { return chain; }, limit() { return chain; },
      maybeSingle() { single = true; return chain; }, single() { single = true; return chain; },
      then(res: (v: unknown) => void) {
        if (op === 'update') { const hit = rows(); hit.forEach((r) => Object.assign(r, patch)); return res({ data: returning ? hit.map((r) => ({ id: r.id })) : null, error: null }); }
        if (op === 'insert') return res({ data: returning ? (single ? inserted[0] : inserted) : null, error: null });
        const rs = rows();
        if (head) return res({ count: rs.length, data: null, error: null });
        return res({ data: single ? (rs[0] ?? null) : rs, error: null });
      },
    };
    return chain;
  };
  return { tables, rpcs, client: { from: q, rpc: async (fn: string, args: unknown) => { rpcs.push({ fn, args }); return { data: fn === 'get_or_create_direct_conversation' ? 'conv1' : ['r1'], error: null }; } } };
}

function setup(answers: string[], last: { provider: string | null } = { provider: 'action' }) {
  const svc = memDb();
  const user = memDb();
  const seen: string[] = [];
  const pushes: Record<string, unknown>[] = [];
  const deps = {
    svc: svc.client, user: user.client, lastRafiq: async () => last.provider,
    extract: async (m: { content: string }[]) => { seen.push(m.map((x) => x.content).join('\n')); return answers.shift() ?? '{"intent":"none"}'; },
    push: async (b: Record<string, unknown>) => { pushes.push(b); },
  } as unknown as ActionDeps;
  return { svc, user, seen, pushes, deps };
}
const elderO = (text: string) => ({ elder: ELDER, text, lang: 'en' as const, g: 'm' as const, elderFirst: 'Ahmed', contacts: [HANEEN, MONA, DOC] });

describe('the elder adds a medicine', () => {
  it('asks the dose and the times, reads back, adds with the elder\'s sign-in on yes, tells the caretaker', async () => {
    const s = setup([
      '{"intent":"add_medicine","name":"Lipitor","dose":null,"times":null}',
      '{"intent":"add_medicine","dose":"1 pill"}',
      '{"intent":"add_medicine","times":["21:00"]}',
    ]);
    const a1 = await elderAction(s.deps, elderO('Add my cholesterol medicine Lipitor, Haneen forgot it'));
    expect(a1?.status).toBe('action_ask_dose');
    const a2 = await elderAction(s.deps, elderO('one pill'));
    expect(a2?.status).toBe('action_ask_times');
    const a3 = await elderAction(s.deps, elderO('at 9 at night'));
    expect(a3).toMatchObject({ status: 'action_confirm', confirm: true });
    expect(s.user.rpcs).toHaveLength(0);                       // nothing yet
    const a4 = await elderAction(s.deps, elderO('yes'));
    expect(a4).toMatchObject({ status: 'action_done', medicine_added: true });
    // the ELDER's client, never the service one
    expect(s.user.rpcs).toEqual([{ fn: 'add_medicine', args: { p_elder_id: ELDER, p_name: 'Lipitor', p_dose: '1 pill', p_times: ['21:00'] } }]);
    expect(s.svc.rpcs).toHaveLength(0);
    expect(s.pushes).toHaveLength(1);
    expect(s.pushes[0]).toMatchObject({ elder_id: ELDER, severity: 'info', source_kind: 'rafiq', exclude_roles: ['doctor'], extra_data: { kind: 'medicine_added' } });
    // the draft is closed and its words cleared
    expect(s.svc.tables.rafiq_actions).toEqual([expect.objectContaining({ status: 'done', draft: {} })]);
    // no circle member's name reached the model
    for (const p of s.seen) { expect(p).not.toContain('Haneen'); expect(p).not.toContain('Ahmed'); }
    expect(s.seen[0]).toContain('<c1>');
  });
  it('"no" cancels, nothing is added', async () => {
    const s = setup(['{"intent":"add_medicine","name":"Lipitor","dose":"1 pill","times":["09:00"]}']);
    expect((await elderAction(s.deps, elderO('add Lipitor 1 pill at 9 morning')))?.status).toBe('action_confirm');
    expect((await elderAction(s.deps, elderO('no')))?.status).toBe('action_cancelled');
    expect(s.user.rpcs).toHaveLength(0);
    expect(s.pushes).toHaveLength(0);
    expect(s.svc.tables.rafiq_actions[0]).toMatchObject({ status: 'cancelled', draft: {} });
  });
  it('"yes but at 10" changes the time instead of adding', async () => {
    const s = setup(['{"intent":"add_medicine","name":"Lipitor","dose":"1 pill","times":["09:00"]}', '{"intent":"add_medicine","times":["10:00"]}']);
    await elderAction(s.deps, elderO('add Lipitor 1 pill at 9 morning'));
    const r = await elderAction(s.deps, elderO('yes but at 10'));
    expect(r?.status).toBe('action_confirm');
    expect(r?.text).toContain('10:00 in the morning');
    expect(s.user.rpcs).toHaveLength(0);
  });
  it('a typed "تمام" after another Rafiq message (a check-in, a relay) is not a yes: the read-back again', async () => {
    const last = { provider: 'action' as string | null };
    const s = setup(['{"intent":"add_medicine","name":"Lipitor","dose":"1 pill","times":["09:00"]}'], last);
    const a1 = await elderAction(s.deps, elderO('add Lipitor 1 pill at 9 morning'));
    last.provider = 'relay';                                   // Rafiq said something else since
    const a2 = await elderAction(s.deps, elderO('تمام'));
    expect(a2).toMatchObject({ status: 'action_confirm', confirm: true });
    expect(s.user.rpcs).toHaveLength(0);
    // …and the Yes BUTTON (it carries the draft's id) still works
    const a3 = await elderAction(s.deps, { ...elderO('Yes'), confirmId: a1!.action_id });
    expect(a3?.status).toBe('action_done');
    expect(s.user.rpcs).toHaveLength(1);
  });
  it('a typed yes long after the read-back is not a yes', async () => {
    const s = setup(['{"intent":"add_medicine","name":"Lipitor","dose":"1 pill","times":["09:00"]}']);
    const t0 = new Date('2026-12-07T10:00:00Z');
    await elderAction({ ...s.deps, now: t0 }, elderO('add Lipitor 1 pill at 9 morning'));
    const r = await elderAction({ ...s.deps, now: new Date(t0.getTime() + 15 * 60_000) }, elderO('yes'));
    expect(r?.status).toBe('action_confirm');
    expect(s.user.rpcs).toHaveLength(0);
  });
  it('a double tap adds the medicine once', async () => {
    const s = setup(['{"intent":"add_medicine","name":"Lipitor","dose":"1 pill","times":["09:00"]}']);
    const a1 = await elderAction(s.deps, elderO('add Lipitor 1 pill at 9 morning'));
    const [x, y] = await Promise.all([
      elderAction(s.deps, { ...elderO('Yes'), confirmId: a1!.action_id }),
      elderAction(s.deps, { ...elderO('Yes'), confirmId: a1!.action_id }),
    ]);
    expect([x?.status, y?.status].sort()).toEqual(['action_done', 'action_dup']);
    expect(s.user.rpcs.filter((r) => r.fn === 'add_medicine')).toHaveLength(1);
  });
  it('an ordinary message costs no model call and is not an action', async () => {
    const s = setup([]);
    expect(await elderAction(s.deps, elderO('I will cook molokhia today'))).toBeNull();
    expect(s.seen).toHaveLength(0);
  });
});

describe('the elder sends a message', () => {
  it('shows the exact words, sends as the elder (via Rafiq) on yes, pushes only that member', async () => {
    const s = setup(['{"intent":"message_member","to":"<c1>","message":"I miss you ❤️"}']);
    const a1 = await elderAction(s.deps, elderO('Tell Haneen I miss her'));
    expect(a1).toMatchObject({ status: 'action_confirm', confirm: true });
    expect(a1?.text).toContain('Haneen');
    expect(a1?.text).toContain('I miss you ❤️');
    const a2 = await elderAction(s.deps, elderO('Yes'));
    expect(a2?.status).toBe('action_done');
    expect(s.user.rpcs).toEqual([{ fn: 'get_or_create_direct_conversation', args: { p_other_user: 'u-haneen' } }]);
    expect(s.user.tables.messages).toEqual([expect.objectContaining({ conversation_id: 'conv1', sender_id: ELDER, body_text: 'I miss you ❤️\n— sent via Rafiq' })]);
    expect(s.pushes[0]).toMatchObject({ recipients: 'user', user_id: 'u-haneen', source_kind: 'rafiq', extra_data: { kind: 'message' } });
    expect(JSON.stringify(s.pushes[0])).not.toContain('miss');    // the push is generic
  });
  it('asks who when it isn\'t clear, and a tap on a name answers it', async () => {
    const s = setup(['{"intent":"message_member","to":null,"message":"I am fine"}']);
    const a1 = await elderAction(s.deps, elderO('tell my family I am fine'));
    expect(a1?.status).toBe('action_ask_to');
    expect(a1?.choices).toEqual(['Haneen', 'Mona', 'Samir']);
    const a2 = await elderAction(s.deps, elderO('Mona'));
    expect(a2?.status).toBe('action_confirm');
    expect(a2?.text).toContain('Mona');
  });
});

describe('a caregiver sends the elder a message', () => {
  const famO = (text: string) => ({ me: 'u-haneen', meFirst: 'Haneen', elder: ELDER, elderFirst: 'Ahmed', elderLang: 'ar' as const, text, lang: 'en' as const });
  it('on yes, the words land in the elder\'s Rafiq chat as a relay, with a push to the elder only', async () => {
    const s = setup(['{"intent":"message_elder","message":"Don\'t forget your medicine 💊"}']);
    const a1 = await familyAction(s.deps, famO('remind him to take his medicine'));
    expect(a1).toMatchObject({ status: 'action_confirm', confirm: true });
    expect(s.svc.tables.rafiq_messages).toHaveLength(0);
    const a2 = await familyAction(s.deps, famO('yes'));
    expect(a2?.status).toBe('action_done');
    expect(s.svc.tables.rafiq_messages).toEqual([expect.objectContaining({ elder_id: ELDER, role: 'rafiq', kind: 'relay', text: '💬 Haneen بيقولك: Don\'t forget your medicine 💊' })]);
    expect(s.pushes[0]).toMatchObject({ recipients: 'elder', source_kind: 'rafiq', extra_data: { screen: 'rafiq-chat', kind: 'relay' } });
    for (const p of s.seen) { expect(p).not.toContain('Haneen'); expect(p).not.toContain('Ahmed'); }
  });
  it('an Arabic read-back confirmed with the English Yes button answers in Arabic (live 2026-12-07)', async () => {
    const s = setup(['{"intent":"message_elder","message":"هكلمك بالليل"}']);
    const a1 = await familyAction(s.deps, { ...famO('قوله اني هكلمه بالليل'), lang: 'ar' });
    expect(a1?.status).toBe('action_confirm');
    const a2 = await familyAction(s.deps, { ...famO('Yes'), lang: 'en', confirmId: a1?.action_id });
    expect(a2?.status).toBe('action_done');
    expect(a2?.text).toMatch(/[\u0600-\u06FF]/);
    expect(a2?.text).not.toMatch(/Sent|will see/);
  });
  it('a change written in the other language still follows that language', () => {
    const row = { id: 'r', elder_id: ELDER, kind: 'message_elder' as const, draft: { lang: 'ar' as const }, expires_at: '' };
    expect(replyLang(row, 'Yes', true, 'en')).toBe('ar');
    expect(replyLang(row, 'no', false, 'en')).toBe('ar');
    expect(replyLang(row, 'yes but make it 10pm instead', false, 'en')).toBe('en');
    expect(replyLang(null, 'Yes', true, 'en')).toBe('en');
  });
  it('"ابعت له اهلا" after a read-back is a new message, never a yes that sends the old words', async () => {
    const s = setup(['{"intent":"message_elder","message":"كلت ولا لسه؟"}', '{"intent":"message_elder","message":"أهلا"}']);
    await familyAction(s.deps, { ...famO('اسالو كل ولا لا'), lang: 'ar' });
    const r = await familyAction(s.deps, { ...famO('ابعت له اهلا'), lang: 'ar' });
    expect(r).toMatchObject({ status: 'action_confirm', confirm: true });
    expect(r?.text).toContain('«أهلا»');
    expect(s.svc.tables.rafiq_messages).toHaveLength(0);
    expect((await familyAction(s.deps, { ...famO('ابعتها'), lang: 'ar' }))?.status).toBe('action_done');   // a plain yes still works
    expect(s.svc.tables.rafiq_messages).toHaveLength(1);
  });
  it('a question about the elder is not a relay', async () => {
    const s = setup([]);
    expect(await familyAction(s.deps, famO('did he take his medicine today?'))).toBeNull();
  });
});

describe('the functions use it the way the tests do', () => {
  const elderFn = readFileSync('supabase/functions/rafiq-chat/index.ts', 'utf8');
  const famFn = readFileSync('supabase/functions/rafiq-family-chat/index.ts', 'utf8');
  it('actions come after the crisis checks and the quota, before the chat model', () => {
    const i = (s: string, k: string) => s.indexOf(k);
    expect(i(elderFn, 'isCrisis(')).toBeLessThan(i(elderFn, 'elderAction('));
    expect(i(elderFn, "rafiq_take_quota")).toBeLessThan(i(elderFn, 'elderAction('));
    expect(i(elderFn, 'elderAction(')).toBeLessThan(i(elderFn, 'modelMessages('));
    expect(i(famFn, 'isCrisis(')).toBeLessThan(i(famFn, 'familyAction('));
    expect(i(famFn, 'asksElderChat(')).toBeLessThan(i(famFn, 'familyAction('));
    expect(i(famFn, "rafiq_take_quota")).toBeLessThan(i(famFn, 'familyAction('));
  });
  it('the elder\'s actions run with the elder\'s own sign-in', () => {
    expect(elderFn).toMatch(/elderAction\(\{\s*svc, user: userClient/);
  });
});

describe('the model never sees Rafiq\'s action turns', () => {
  it('drops read-backs, "Done ✓", the answers to them and relayed words', () => {
    const rows = [
      { role: 'elder', text: 'hi', provider: null, kind: 'chat' },
      { role: 'rafiq', text: 'Hello!', provider: 'deepseek', kind: 'chat' },
      { role: 'elder', text: 'add Lipitor', provider: null, kind: 'chat' },
      { role: 'rafiq', text: 'How much?', provider: 'action', kind: 'chat' },
      { role: 'elder', text: 'Yes', provider: null, kind: 'chat' },
      { role: 'rafiq', text: 'Done ✓', provider: 'action', kind: 'chat' },
      { role: 'rafiq', text: '💬 Haneen says: hi', provider: 'relay', kind: 'relay' },
      { role: 'elder', text: 'how are you?', provider: null, kind: 'chat' },
    ];
    expect(withoutActions(rows).map((r) => r.text)).toEqual(['hi', 'Hello!', 'how are you?']);
  });
  it('the reply filter catches the model claiming it added or sent something', () => {
    for (const t of ['I\'ve added it to your list', 'I added your medicine', 'It\'s sent!', 'أنا ضفته خلاص', 'ضفتهولك يا حاج', 'بعتهاله']) expect(contactOffer(t), t).toBe(true);
    for (const t of ['You can add it from the Medicines screen', 'ممكن تضيفه من شاشة الأدوية']) expect(contactOffer(t), t).toBe(false);
  });
});

describe('chronological', () => {
  it('orders oldest first and puts the person before Rafiq on a tie', () => {
    const t = '2026-12-07T11:00:00.000Z', u = '2026-12-07T11:01:00.000Z';
    const rows = [
      { role: 'rafiq', text: 'A2', created_at: u }, { role: 'elder', text: 'Q2', created_at: u },
      { role: 'rafiq', text: 'A1', created_at: t }, { role: 'elder', text: 'Q1', created_at: t },
    ];
    expect(chronological(rows).map((r) => r.text)).toEqual(['Q1', 'A1', 'Q2', 'A2']);
  });
  it('keeps a check-in then a relay (both Rafiq, same time) in the order saved', () => {
    const t = '2026-12-07T11:00:00.000Z';
    const rows = [{ role: 'rafiq', text: 'second', created_at: t }, { role: 'rafiq', text: 'first', created_at: t }];
    expect(chronological(rows).map((r) => r.text)).toEqual(['first', 'second']);
  });
});

// ── step35a: "add this diagnosis to the history?" after Rafiq read a paper ─────────
describe('add a diagnosis from a paper', () => {
  it('the Yes button adds it with the elder\'s own sign-in', async () => {
    const s = setup([], { provider: 'paper_offer' });
    const id = await offerCondition(s.svc.client as never, { author: ELDER, elder: ELDER, condition: 'high_bp', label: 'high blood pressure', lang: 'en' });
    expect(id).toBeTruthy();
    const r = await elderAction(s.deps, { ...elderO('Yes'), confirmId: id });
    expect(r?.status).toBe('action_done');
    expect(r?.text).toContain('high blood pressure');
    expect(s.user.rpcs).toEqual([{ fn: 'add_health_condition', args: { p_elder: ELDER, p_condition: 'high_bp' } }]);
    expect(s.svc.rpcs).toEqual([]);
  });
  it('a typed yes counts right after the paper reading', async () => {
    const s = setup([], { provider: 'paper_offer' });
    await offerCondition(s.svc.client as never, { author: ELDER, elder: ELDER, condition: 'type 2 diabetes', label: 'type 2 diabetes', lang: 'en' });
    expect((await elderAction(s.deps, elderO('yes')))?.status).toBe('action_done');
  });
  it('no cancels; anything else closes it and goes on (the prescription invites «add a medicine»)', async () => {
    const s = setup(['{"intent":"add_medicine","name":"Concor","dose":null,"times":null}'], { provider: 'paper_offer' });
    await offerCondition(s.svc.client as never, { author: ELDER, elder: ELDER, condition: 'high_bp', label: 'high blood pressure', lang: 'en' });
    const r = await elderAction(s.deps, elderO('add a medicine Concor'));
    expect(r?.status).toBe('action_ask_dose');
    expect(s.svc.tables.rafiq_actions.filter((x) => x.kind === 'add_condition')[0].status).toBe('cancelled');
    expect(s.user.rpcs).toEqual([]);
    const t = setup([], { provider: 'paper_offer' });
    await offerCondition(t.svc.client as never, { author: ELDER, elder: ELDER, condition: 'high_bp', label: 'x', lang: 'en' });
    expect((await elderAction(t.deps, elderO('no')))?.status).toBe('action_cancelled');
    const u = setup([], { provider: 'paper_offer' });
    await offerCondition(u.svc.client as never, { author: ELDER, elder: ELDER, condition: 'high_bp', label: 'x', lang: 'en' });
    expect(await elderAction(u.deps, elderO('how are you today?'))).toBeNull();
  });
});

describe('meals of a plan as reminders (step35c)', () => {
  const meals = [
    { date: '2026-12-10', slot: 'breakfast' as const, title: 'فول بزيت زيتون' },
    { date: '2026-12-10', slot: 'lunch' as const, title: 'سمك مشوي مع أرز' },
  ];
  it('the Yes button sets them with the elder\'s own sign-in', async () => {
    const s = setup([], { provider: 'plan_offer' });
    const id = await offerMeals(s.svc.client as never, { author: ELDER, elder: ELDER, meals, lang: 'ar' });
    const r = await elderAction(s.deps, { ...elderO('أيوه'), lang: 'ar', confirmId: id });
    expect(r?.status).toBe('action_done');
    expect(r?.text).toContain('اسأل رفيق عن الطريقة');
    expect(s.user.rpcs).toEqual([{ fn: 'add_meal_reminders', args: { p_elder: ELDER, p_meals: meals } }]);
  });
  it('a typed yes right after the plan counts; «ضيف دوا» starts the medicine instead', async () => {
    const s = setup([], { provider: 'plan_offer' });
    await offerMeals(s.svc.client as never, { author: ELDER, elder: ELDER, meals, lang: 'en' });
    expect((await elderAction(s.deps, elderO('yes')))?.status).toBe('action_done');
    const t = setup(['{"intent":"add_medicine","name":null,"dose":null,"times":null}'], { provider: 'plan_offer' });
    await offerMeals(t.svc.client as never, { author: ELDER, elder: ELDER, meals, lang: 'en' });
    expect((await elderAction(t.deps, elderO('add a medicine')))?.status).toBe('action_ask_name');
    expect(t.user.rpcs).toEqual([]);
  });
});

describe('"may I tell your family what you ate?" (step37a)', () => {
  const o = (text: string, confirmId?: string) => ({ ...elderO(text), lang: 'ar' as const, confirmId });
  const offer = (s: ReturnType<typeof setup>) => offerShareMeals(s.svc.client as never, { elder: ELDER, source: 'm1', lang: 'ar' });
  it('a yes (button or typed) is saved with the elder\'s own sign-in and says which message it was about', async () => {
    for (const typed of [false, true]) {
      const s = setup([], { provider: 'ate_ask' });
      const id = await offer(s);
      const r = await elderAction(s.deps, o('أيوه', typed ? undefined : id!));
      expect(r).toMatchObject({ done: 'share_meals', source: 'm1', status: 'action_done' });
      expect(s.user.rpcs).toEqual([{ fn: 'set_rafiq_meals_sharing', args: { p_on: true } }]);
      expect(s.svc.rpcs).toEqual([]);
      expect(s.pushes).toEqual([]);
    }
  });
  it('a no is saved as a no, and nothing is kept', async () => {
    const s = setup([], { provider: 'ate_ask' });
    await offer(s);
    const r = await elderAction(s.deps, o('لا'));
    expect(r?.done).toBeUndefined();
    expect(r?.text).toContain('مش هقول لحد');
    expect(s.user.rpcs).toEqual([{ fn: 'set_rafiq_meals_sharing', args: { p_on: false } }]);
  });
  it('anything else is not a yes; Rafiq does not ask again that week', async () => {
    const s = setup([], { provider: 'ate_ask' });
    expect(await offer(s)).toBeTruthy();
    expect(await elderAction(s.deps, o('الجو حلو النهارده'))).toBeNull();
    expect(s.user.rpcs).toEqual([]);
    expect(await offer(s)).toBeNull();
  });
  it('a typed yes to a LATER message is asked again, not taken', async () => {
    const s = setup([], { provider: 'deepseek' });
    await offer(s);
    expect(await elderAction(s.deps, o('أيوه'))).toMatchObject({ confirm: true, status: 'action_confirm' });
    expect(s.user.rpcs).toEqual([]);
  });
});
