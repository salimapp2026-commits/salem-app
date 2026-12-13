// Rafiq chat, Phase B (native): the consent copy the founder approved and how the chat
// reads rafiq-chat's answer.
import { describe, expect, it } from 'vitest';
import * as C from '../native/src/lib/rafiqChat/consentCopy';
import { toAnswer } from '../native/src/lib/rafiqChat/answer';

describe('consent copy', () => {
  it('main screen = the 4 short lines with icons, Arabic + English', () => {
    expect(C.SHORT.map((l) => l.icon)).toEqual(['💬', '🔒', '👪', '🚨', '🩺']);
    for (const l of C.SHORT) { expect(l.ar.length).toBeGreaterThan(10); expect(l.en).toMatch(/[a-z]/i); }
    expect(C.SHORT[1].ar).toBe('أهلك ودكتورك مش بيقروا كلامك');
    expect(C.SHORT[4].ar).toContain('من الإعدادات');
  });

  it('"not kept" is promised for WRITTEN text only (Fireworks covers prompts/replies, not images or audio)', () => {
    expect(C.SHORT[0].ar).toContain('الكلام المكتوب مش بيتحفظ');
    expect(C.DETAILS.ar[0]).toContain('مش بتحتفظ بالكلام المكتوب');
    expect(C.DETAILS.en[0]).toContain("doesn't keep written text");
    const all = [...C.DETAILS.ar, ...C.DETAILS.en, ...C.SHORT.flatMap((l) => [l.ar, l.en])].join(' ');
    expect(all).not.toMatch(/doesn't keep (them|the photos|images|audio|recordings)/i);
    expect(all).not.toMatch(/مش بتحتفظ (بالصور|بالتسجيلات|بيهم)/);
  });

  it('says the name, phone and location are not sent (true since modelMessages masks the name)', () => {
    expect(C.DETAILS.ar[0]).toContain('اسمك ورقم تليفونك ومكانك مش بيتبعتوا');
    expect(C.DETAILS.en[0]).toContain('Your name, phone number and location are not sent');
  });

  it('no diagnosis words, ever', () => {
    const all = JSON.stringify(C);
    expect(all).not.toMatch(/depress|اكتئاب|diagnos|تشخيص/i);
  });

  it('the two sharing boxes and the buttons are the approved words', () => {
    expect(C.SHARE_MOOD.ar).toBe('خلّي أهلي يعرفوا حالتي المزاجية وخططي زي الطبخ والمشي (من غير كلامي)');
    expect(C.SHARE_IMAGES.ar).toBe('خلّي أهلي يشوفوا التحاليل والأشعة اللي ببعتها');
    expect([C.TURN_ON.ar, C.NOT_NOW.ar, C.DETAILS_LABEL.ar]).toEqual(['شغّل', 'مش دلوقتي', 'التفاصيل']);
    expect(C.HONORIFIC).toEqual({ male: 'يا حاج', female: 'يا حاجة' });
  });
});

describe('toAnswer', () => {
  it('a model reply', () => {
    expect(toAnswer(200, { reply: ' أهلا ', provider: 'deepseek' })).toEqual({ ok: true, reply: 'أهلا', provider: 'deepseek', urgent: false });
    expect(toAnswer(200, { reply: 'x', provider: 'crisis', crisis: true })).toMatchObject({ ok: true, urgent: true });
    expect(toAnswer(200, { reply: 'x', provider: 'crisis', urgent: true })).toMatchObject({ ok: true, urgent: true });
  });
  it('the daily limit keeps its own kind line', () => {
    expect(toAnswer(429, { error: 'daily_limit', reply: 'نكمل بكرة' })).toEqual({ ok: false, reason: 'daily_limit', reply: 'نكمل بكرة' });
  });
  it.each([[0, null], [401, null], [403, { error: 'no_consent' }], [500, { error: 'x' }], [200, { reply: '   ' }], [200, 'oops'], [429, {}]])(
    'anything else → built-in replies (%s)', (status, body) => expect(toAnswer(status, body)).toEqual({ ok: false, reason: 'fallback' }));
});

describe('step34d: the family line + the caregiver consent (founder-approved wording, 2026-12-05)', () => {
  it('the elder sees the family line, short and in the details; "never your chats" kept', () => {
    const l = C.SHORT.find((x) => x.icon === C.FAMILY_LINE_ICON)!;
    expect(l.ar).toBe('أهلك في دايرة الرعاية يقدروا يسألوا رفيق عن أدويتك وقراءاتك — عمرهم ما هيشوفوا كلامك معاه');
    expect(l.en).toBe('Family in your care circle can ask Rafiq about your medicines and readings — never your chats.');
    expect(C.DETAILS.ar.join(' ')).toContain('بتتبعت لنفس الشركة');
    expect(C.DETAILS.en.join(' ')).toContain('They never see your chats with Rafiq');
  });

  it('the caregiver consent: the approved 3 lines, gendered for the elder', () => {
    const m = C.familyCopy('أحمد', 'male');
    expect(m.SHORT.map((x) => x.icon)).toEqual(['💬', '🔒', '🩺']);
    expect(m.SHORT[0].ar).toBe('اسأل رفيق عن أدوية أحمد وقراءاته — سؤالك وأدويته وقراءاته بتتبعت لشركة في أمريكا، والكلام المكتوب مش بيتحفظ عندهم');
    expect(m.SHORT[1].ar).toBe('رفيق مش بيشوف كلام أحمد معاه، ومحدش غيرك بيقرا أسئلتك');
    expect(m.SHORT[2].ar).toBe('رفيق مش دكتور وممكن يغلط — لو في حاجة مقلقة كلّم الدكتور');
    const f = C.familyCopy('Samia', 'female');
    expect(f.SHORT[0].ar).toContain('وقراءاتها — سؤالك وأدويتها وقراءاتها');
    expect(f.SHORT[0].en).toContain('her medicines and readings');
  });
});

describe('step34e: the consent is Rafiq\'s message in the chat (founder, 2026-12-07)', () => {
  it('shows the approved lines unchanged, in order, plus the actions line after the family line', () => {
    const lines = C.elderConsentLines();
    expect(lines.filter((l) => l.icon !== C.ACTIONS_ICON)).toEqual(C.SHORT);
    expect(lines.map((l) => l.icon)).toEqual(['💬', '🔒', '👪', '🤝', '🚨', '🩺']);
    // the retention and "never your chats" claims are the approved ones, untouched
    expect(lines[0].ar).toContain('والكلام المكتوب مش بيتحفظ عندهم');
    expect(lines[2].en).toContain('never your chats');
    // the new line: only after a yes, and the caregiver hears about a new medicine
    expect(C.ACTIONS_LINE.ar).toContain('بعد ما توافق بس');
    expect(C.ACTIONS_LINE.en).toContain('only after you say yes');
    expect(C.ACTIONS_LINE.en).toContain('your caregiver is told about a new medicine');
  });
  it('the caregiver\'s relay line follows the elder\'s gender', () => {
    expect(C.familyRelayLine('Ahmed', 'male').en).toContain('tell him');
    expect(C.familyRelayLine('Mona', 'female').ar).toContain('قولها');
  });
  it('toAnswer passes the action fields through', () => {
    expect(toAnswer(200, { reply: 'Send it?', provider: 'action', confirm: true, choices: ['Haneen', 3, ''], medicine_added: true }))
      .toEqual({ ok: true, reply: 'Send it?', provider: 'action', urgent: false, confirm: true, choices: ['Haneen'], medicineAdded: true });
    expect(toAnswer(200, { reply: 'hi', provider: 'deepseek' })).toEqual({ ok: true, reply: 'hi', provider: 'deepseek', urgent: false });
  });
});
