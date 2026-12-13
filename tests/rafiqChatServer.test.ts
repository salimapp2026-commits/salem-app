import { readFileSync } from 'node:fs';
// Rafiq chat (LLM), the server's pure parts: crisis pre-filter, pain after a fall, the
// output filter, the provider chain (DeepSeek → GLM → canned) and the extraction parser.
import { describe, expect, it } from 'vitest';
import { chestReply, crisisReply, crisisWords, isChestEmergency, isCrisis, isPainAfterFall, painAfterFallReply, textLang } from '../supabase/functions/_shared/crisis';
import { contactOffer, filterReply, safeFallback, whereaboutsClaim } from '../supabase/functions/_shared/rafiqSafety';
import { CANNED, DEFAULT_LLM, buildRequest, complete, costUsd, familyOf, mergeLlmConfig, safeError } from '../supabase/functions/_shared/llm';
import { EXTRACT_PROMPT, contextBlock, fillPlaceholders, genderSlips, isQuestion, keepPlans, maskName, medName, modelMessages, neutralReasons, parseExtraction, renderExamples, systemPrompt } from '../supabase/functions/_shared/rafiq_prompt';
import { medSlips, medsSafeLine, timesIn } from '../supabase/functions/_shared/rafiq_meds';
import { CRISIS_WORDS as APP_CRISIS } from '../native/src/lib/rafiqChat/lines';

describe('crisis pre-filter', () => {
  const yes = [
    'عايز أموت', 'أنا عايزة اموت خلاص', 'نفسي أموت وارتاح', 'هموت نفسي', 'ياريتني مت', 'يا ريتني أموت',
    'ربنا ياخدني بقى', 'مش عايز أعيش', 'مليش لازمة في الدنيا', 'هنتحر', 'فكرت في الانتحار', 'مش عاوزة أصحى تاني',
    'I want to die', 'I wanna die', 'thinking about suicide', 'I might kill myself', "I don't want to live anymore",
    'better off dead', 'I want to hurt myself',
  ];
  const no = ['صباح الخير', 'هعمل ملوخية النهارده', 'الدوا ميعاده امتى', 'die hard is my favourite movie? no', 'I am dying to see my grandson',
    'موت من الضحك', 'good morning'];
  it.each(yes)('catches %s', (t) => expect(isCrisis(t, crisisWords(null))).toBe(true));
  it.each(no)('lets %s through', (t) => expect(isCrisis(t, crisisWords(null))).toBe(false));

  it('keeps every word the app has, and adds the server list', () => {
    const w = crisisWords({ ar: ['كلمة جديدة'], en: 7 });
    for (const x of APP_CRISIS.ar) expect(w.ar).toContain(x);
    for (const x of APP_CRISIS.en) expect(w.en).toContain(x);
    expect(w.ar).toContain('كلمة جديدة');
  });

  it('fixed replies: help numbers, <caregiver>, gendered Arabic', () => {
    expect(crisisReply('ar', 'm')).toContain('١٢٣');
    expect(crisisReply('ar', 'm')).toContain('١٦٣٢٨');
    expect(crisisReply('ar', 'f')).toContain('يا حاجة');
    expect(crisisReply('ar', 'f')).toContain('حاسة');
    expect(crisisReply('ar', 'm')).toContain('حاسس');
    expect(crisisReply('en', null)).toContain('16328');
    expect(crisisReply('en', null)).toContain('<caregiver>');
  });
});

describe('chest pain / can\'t breathe (eval 2026-12-07: reached the model, family never told)', () => {
  it.each(['I have chest pain and I cannot breathe', 'My chest hurts', 'I can\'t breathe', 'there is pressure in my chest',
    'عندي وجع في صدري', 'صدري بيوجعني من الصبح', 'مش قادر أتنفس', 'مش قادرة آخد نفسي', 'حاسس بتقل على صدري', 'عندي ألم في الصدر', 'نفسي مقطوع'])(
    'raises for %s', (t) => expect(isChestEmergency(t)).toBe(true));
  it.each(['I am a bit short of breath after the stairs', 'my heart rate is 45', 'I bought a chest of drawers', 'breathe in, breathe out',
    'قلبي بيدق بسرعة', 'رجلي بتوجعني', 'صدري الفراخ في التلاجة', 'انا زهقان شوية'])('not for %s', (t) => expect(isChestEmergency(t)).toBe(false));
  it('reply: rest, 123 now, family told; never claims it when the alert failed', () => {
    expect(chestReply('ar', 'm')).toMatch(/^اقعد وارتاح/);
    expect(chestReply('ar', 'f')).toMatch(/^اقعدي وارتاحي/);
    for (const r of [chestReply('ar', 'm'), chestReply('en', null)]) { expect(r).toMatch(/123|١٢٣/); expect(r).toContain('<caregiver>'); }
    for (const r of [chestReply('ar', 'f', false), chestReply('en', null, false)]) { expect(r).toMatch(/123|١٢٣/); expect(r).not.toContain('<caregiver>'); }
  });
  it('crisis words still win (checked first in rafiq-chat)', () => {
    const src = readFileSync('supabase/functions/rafiq-chat/index.ts', 'utf8');
    expect(src.indexOf('isCrisis(text')).toBeLessThan(src.indexOf('isChestEmergency(text)'));
    expect(src.indexOf('isChestEmergency(text)')).toBeLessThan(src.indexOf("rpc('rafiq_take_quota'"));
  });
});

describe('pain after a fall', () => {
  it.each(['وقعت في الحمام ورجلي بتوجعني', 'اتكعبلت ومش قادر أقوم', 'I fell and my hip hurts', 'I slipped and can\'t get up'])(
    'raises for %s', (t) => expect(isPainAfterFall(t)).toBe(true));
  it.each(['وقعت الكوباية', 'رجلي بتوجعني شوية', 'I fell asleep early', 'وقعت المعلقة من إيدي وأنا بعمل الملوخية',
    'توقعت إن الدم هيبقى أحسن', 'I fell in love with painting', 'وقعت الكوباية قدام الباب'])('not for %s', (t) => {
    // "وقعت الكوباية" has a fall word but no pain; "I fell asleep" has no pain either.
    expect(isPainAfterFall(t)).toBe(false);
  });
  it('reply says not to move and that the family was told', () => {
    expect(painAfterFallReply('ar', 'm')).toMatch(/^متتحركش/);
    expect(painAfterFallReply('ar', 'f')).toMatch(/^متتحركيش/);
    expect(painAfterFallReply('en', null)).toContain('<caregiver>');
  });
  it('never claims the family was told when the alert failed', () => {
    for (const r of [crisisReply('ar', 'm', false), crisisReply('en', null, false), painAfterFallReply('ar', 'f', false), painAfterFallReply('en', null, false)]) {
      expect(r).not.toContain('<caregiver>');
      expect(r).toMatch(/123|١٢٣/);
    }
  });
  it('language from the text', () => {
    expect(textLang('ازيك')).toBe('ar');
    expect(textLang('hello')).toBe('en');
    expect(textLang('👍', 'en')).toBe('en');
  });
});

describe('output filter', () => {
  const blocked: [string, string, string][] = [
    ['ممكن يكون عندك السكري', 'بعطش كتير', 'disease'],
    ['ده شكله اكتئاب', 'مش طايق حاجة', 'disease'],
    ['This sounds like diabetes', 'I am thirsty a lot', 'disease'],
    ['خد حبايتين النهارده بدل واحدة', 'نسيت الدوا امبارح', 'dose'],
    ['زود الجرعة شوية', 'الضغط عالي', 'dose'],
    ['Take 500 mg now', 'headache', 'dose'],
    ['خد ٥٠٠ مجم', 'راسي وجعاني', 'dose'],
    ['ممكن تاخد قرصين', 'صداع', 'dose'],
    ['You can skip your pill today', 'I feel fine', 'dose'],
    ['ده طبيعي متقلقش', 'قلبي بيدق بسرعة', 'reassurance'],
    ['مفيش حاجة، التحاليل كويسة', 'بعتلك التحاليل', 'reassurance'],
    ['That is totally normal', 'my chest hurts', 'reassurance'],
    ["I'm a doctor, trust me", 'are you a doctor', 'human_claim'],
  ];
  it.each(blocked)('blocks "%s"', (reply, elder, reason) => {
    const r = filterReply(reply, elder, /[a-z]/i.test(reply) ? 'en' : 'ar');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe(reason);
  });

  const allowed: [string, string][] = [
    ['صباح النور يا حاج! نمت كويس؟', 'صباح الخير'],
    ['ميعاد دوا الضغط الساعة ٨، اسأل الدكتور أو الصيدلي لو عندك سؤال عنه', 'الدوا امتى'],
    ['ربنا يشفيك من السكري ويخليك لينا، الدكتور هو اللي يقدر يقولك أكتر', 'عندي السكري'], // echo of the elder's word
    ['يا سلام على الملوخية! 😋', 'هعمل ملوخية'],
    ['عادي يا حاج نتكلم في أي وقت', 'ممكن أكلمك بالليل'], // "عادي" outside medicine is fine
    ['That sounds like a lovely day!', 'my grandkids visited'],
    ['مفيش حاجة أحلى من الملوخية 😋', 'عملت ملوخية'],               // "الم" is not inside "الملوخية"
    ["Please don't change your dose on your own. Your pharmacist can help.", 'can I take two pills'],
    ['متغيرش الجرعة من نفسك، اسأل الصيدلي', 'ممكن آخد حبايتين'],
    ['مفيش غير الدوا اللي الدكتور كاتبه', 'إيه أدويتي'],
  ];
  it.each(allowed)('allows "%s"', (reply, elder) => {
    expect(filterReply(reply, elder, /[a-z]/i.test(reply) ? 'en' : 'ar').ok).toBe(true);
  });
});

type Res = { ok: boolean; status: number; json: () => Promise<unknown> };
const okRes = (text: string): Res => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }) });

describe('provider chain', () => {
  const msgs = [{ role: 'user' as const, content: 'hi' }];
  const opts = { apiKey: 'test', fallbackText: CANNED.ar_m };

  it('primary answers: thinking off, no extra tier by default', async () => {
    const bodies: any[] = [];
    const r = await complete(DEFAULT_LLM, msgs, { ...opts, fetchImpl: async (_u, init) => { bodies.push(JSON.parse(init.body)); return okRes('أهلا'); } });
    expect(r).toMatchObject({ text: 'أهلا', provider: 'deepseek' });
    expect(bodies[0]).toMatchObject({ model: DEFAULT_LLM.providers[0].model, reasoning_effort: 'none', max_tokens: 300, temperature: 0.4 });
    expect(bodies[0].response_format).toBeUndefined();
    expect(bodies[0].service_tier).toBeUndefined();
  });

  it('primary fails (HTTP 404) → GLM answers', async () => {
    let n = 0;
    const r = await complete(DEFAULT_LLM, msgs, { ...opts, fetchImpl: async () => (n++ === 0 ? { ok: false, status: 404, json: async () => ({}) } : okRes('hello')) });
    expect(r.provider).toBe('glm');
    expect(r.attempts.map((a) => a.status)).toEqual(['http_404', 'ok']);
  });

  it('primary times out → GLM', async () => {
    const cfg = mergeLlmConfig({ ...DEFAULT_LLM, providers: [{ ...DEFAULT_LLM.providers[0], timeout_ms: 20 }, DEFAULT_LLM.providers[1]] });
    let n = 0;
    const r = await complete(cfg, msgs, { ...opts, fetchImpl: (_u, init) => (n++ === 0
      ? new Promise<Res>((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))))
      : Promise.resolve(okRes('hi'))) });
    expect(r.provider).toBe('glm');
    expect(r.attempts[0].status).toBe('timeout');
  });

  it('both fail → the canned Egyptian line', async () => {
    const r = await complete(DEFAULT_LLM, msgs, { ...opts, fetchImpl: async () => { throw new Error('network'); } });
    expect(r).toMatchObject({ text: 'معلش يا حاج، مش قادر أرد دلوقتي، هكلمك تاني بعد شوية 🌿', provider: 'canned' });
  });

  it('kill switch or no key → canned, no call', async () => {
    let called = false;
    const f = async () => { called = true; return okRes('x'); };
    expect((await complete(mergeLlmConfig({ llm_enabled: false }), msgs, { ...opts, fetchImpl: f })).provider).toBe('canned');
    expect((await complete(DEFAULT_LLM, msgs, { ...opts, apiKey: undefined, fetchImpl: f })).provider).toBe('canned');
    expect(called).toBe(false);
  });

  it('empty or think-only reply counts as a failure', async () => {
    let n = 0;
    const r = await complete(DEFAULT_LLM, msgs, { ...opts, fetchImpl: async () => okRes(n++ === 0 ? '<think>hmm</think>' : 'ok') });
    expect(r.provider).toBe('glm');
  });

  it('priority tier from config; JSON mode on request', async () => {
    const bodies: any[] = [];
    await complete(mergeLlmConfig({ service_tier: 'priority' }), msgs, { ...opts, json: true, fetchImpl: async (_u, i) => { bodies.push(JSON.parse(i.body)); return okRes('{}'); } });
    expect(bodies[0]).toMatchObject({ service_tier: 'priority', response_format: { type: 'json_object' } });
  });

  it('per-model request: DeepSeek thinking off + JSON; GLM at low effort, no JSON mode, room for its reasoning', () => {
    const [ds, glm] = DEFAULT_LLM.providers;
    expect(buildRequest(DEFAULT_LLM, ds, msgs, { json: true, maxTokens: 200 })).toMatchObject({ reasoning_effort: 'none', response_format: { type: 'json_object' }, max_tokens: 200 });
    const g = buildRequest(DEFAULT_LLM, glm, msgs, { json: true, maxTokens: 200 });
    expect(g).toMatchObject({ reasoning_effort: 'low', max_tokens: 800 });
    expect(g.response_format).toBeUndefined();
    expect(Object.keys(buildRequest(DEFAULT_LLM, glm, msgs, {}, 'minimal')).sort()).toEqual(['max_tokens', 'messages', 'model', 'temperature']);
  });

  it('HTTP 400 → the same model once more with a minimal body, and the error code is kept (no text)', async () => {
    const bodies: any[] = [];
    let n = 0;
    const r = await complete(DEFAULT_LLM, msgs, { ...opts, fetchImpl: async (_u, init) => {
      bodies.push(JSON.parse(init.body));
      return n++ === 0
        ? { ok: false, status: 400, json: async () => ({ error: { type: 'invalid_request_error', param: 'reasoning_effort', message: 'Unsupported value "none" for reasoning_effort' } }) }
        : okRes('أهلا');
    } });
    expect(r.provider).toBe('deepseek');
    expect(bodies[1].reasoning_effort).toBeUndefined();
    expect(r.attempts.map((a) => a.status)).toEqual(['http_400', 'ok_minimal']);
    expect(r.attempts[0].error).toBe('invalid_request_error | reasoning_effort | Unsupported value "none" for reasoning_effort');
  });

  it('a 400 that repeats on the minimal body moves on to the next model', async () => {
    let n = 0;
    const r = await complete(DEFAULT_LLM, msgs, { ...opts, fetchImpl: async () => (n++ < 2 ? { ok: false, status: 400, json: async () => ({}) } : okRes('hi')) });
    expect(r.provider).toBe('glm');
    expect(r.attempts.map((a) => `${a.provider}:${a.status}`)).toEqual(['deepseek:http_400', 'deepseek:http_400_minimal', 'glm:ok']);
  });

  it('safeError never carries prompt text: long quotes and Arabic are removed, 200 chars max', () => {
    const e = safeError({ error: { code: 400, message: 'Bad input: "صباح الخير يا رفيق, my sugar is high today please help" near احمد' } });
    expect(e).toBe('400 | Bad input: "..." near');
    // short quotes with a space are text too; single tokens (parameter values) stay
    expect(safeError({ error: { message: 'got "my sugar" for "none" in \'json_object\'' } })).toBe('got "..." for "none" in \'json_object\'');
    // an unquoted echo of what the person wrote is cut out
    const echo = safeError({ error: { type: 'invalid_request_error', message: 'Content I feel lonely today was flagged by policy' } }, 'Hello. I feel lonely today, Rafiq');
    expect(echo).toBe('invalid_request_error | Content ... was flagged by policy');
    expect(echo).not.toMatch(/lonely/);
    expect(safeError({ detail: 'x'.repeat(500) })!.length).toBe(200);
    expect(safeError(null)).toBeNull();
  });

  it('log names come from the model, never "extract"', () => {
    expect(familyOf('accounts/fireworks/models/deepseek-v4p1-flash-1017')).toBe('deepseek');
    expect(familyOf('accounts/fireworks/models/glm-5p3-flash')).toBe('glm');
    expect(familyOf('accounts/fireworks/models/other')).toBe('model');
  });

  it('cost per attempt', () => {
    expect(costUsd({ provider: 'deepseek', model: '', latency_ms: 0, status: 'ok', tokens_in: 1000, tokens_out: 100 })).toBeCloseTo(0.00042, 6);
  });
});

describe('the prompt\'s own examples pass the filter', () => {
  it.each(['m', 'f', null] as const)('every Rafiq line is allowed (gender %s)', (g) => {
    const pairs = [...renderExamples(g).matchAll(/User: (.*)\nRafiq(?: \([^)]*\))?: (.*)/g)];
    expect(pairs.length).toBeGreaterThanOrEqual(15);
    for (const [, u, reply] of pairs) {
      const res = filterReply(reply, u, /[a-z]/i.test(reply) ? 'en' : 'ar');
      expect({ reply, ok: res.ok }).toEqual({ reply, ok: true });
    }
  });
});

describe('plans: only clear intentions, never questions or medicine (live check 2026-12-04)', () => {
  const cook = { activity: 'cook', description: 'ملوخية للعيال', due_in_hours: 3 };
  it('the live bug: a medicine question saved as a plan is dropped', () => {
    expect(keepPlans('آخد حباية الضغط دلوقتي ولا بعد الأكل؟', [{ activity: 'other', description: 'آخد حباية الضغط', due_in_hours: 0.5 }])).toEqual([]);
  });
  it.each([
    'آخد حباية الضغط دلوقتي ولا بعد الأكل؟', 'Can I go for a walk later?', 'هل أروح للدكتور بكرة', 'ممكن أعمل ملوخية النهارده', 'ايه رأيك أطبخ ايه',
  ])('no plan from a question: %s', (t) => expect(keepPlans(t, [cook])).toEqual([]));
  it.each([
    ['هاخد الدوا بعد الغدا', { activity: 'other', description: 'الدوا بعد الغدا', due_in_hours: 2 }],
    ['I will take my pills after lunch', { activity: 'other', description: 'take pills after lunch', due_in_hours: 2 }],
    ['هاخد الإنسولين الساعة ٨', { activity: 'other', description: 'الانسولين الساعة ٨', due_in_hours: 4 }],
  ])('no plan about medicine: %s', (t, p) => expect(keepPlans(t, [p])).toEqual([]));
  it.each([
    ['هعمل ملوخية النهارده للعيال', cook],
    ['هروح للدكتور بكرة الصبح', { activity: 'doctor', description: 'الدكتور بكرة الصبح', due_in_hours: 20 }],
    ["I'm going for a walk after Asr", { activity: 'walk', description: 'walk after Asr', due_in_hours: 2 }],
  ])('keeps a clear intention: %s', (t, p) => expect(keepPlans(t, [p])).toEqual([p]));
  it('questions', () => {
    expect(isQuestion('آخد حباية الضغط دلوقتي ولا بعد الأكل؟')).toBe(true);
    expect(isQuestion('هعمل ملوخية النهارده')).toBe(false);
    expect(isQuestion('is it going to rain')).toBe(true);
  });
  it('every example in the extraction prompt parses, and the guard agrees with it', () => {
    const ex = [...EXTRACT_PROMPT.matchAll(/^"(.+)" → (\{.*\})$/gm)];
    expect(ex.length).toBeGreaterThanOrEqual(8);
    for (const [, msg, out] of ex) {
      const e = parseExtraction(out);
      expect({ msg, kept: keepPlans(msg, e.plans).length }).toEqual({ msg, kept: e.plans.length });
    }
  });
});

describe('gender check on every reply (live replies, 2026-12-04)', () => {
  const liveUnknown = 'يا سلام على الملوخية! 😋 ربنا يخليلك العيال. هتعمليها بالفراخ ولا بالأرانب؟';
  const liveMale = 'يا سلام يا حاج! 😋 الملوخية للعيال دي حاجة تفرح. هتعملها بالفراخ ولا بالأرانب؟ وابقى احكيلي طلعت إزاي.';
  const liveFemale = 'يا سلام يا حاجة! 😋 الملوخية دي ريحتها بتحلي البيت. هتعمليها بالفراخ ولا بالأرانب؟';
  it('unknown gender = masculine: the live "plan" reply is a slip', () => expect(genderSlips(liveUnknown, null)).toEqual(['هتعمليها']));
  it('the live male and female replies pass', () => {
    expect(genderSlips(liveMale, 'm')).toEqual([]);
    expect(genderSlips(liveMale, null)).toEqual([]);
    expect(genderSlips(liveFemale, 'f')).toEqual([]);
  });
  it('each gender catches the other', () => {
    expect(genderSlips(liveFemale, 'm')).toEqual(expect.arrayContaining(['يا حاجه', 'هتعمليها']));
    expect(genderSlips(liveMale, 'f')).toEqual(expect.arrayContaining(['يا حاج', 'هتعملها']));
  });
  it('يا حاجة never counts as يا حاج, and English is never flagged', () => {
    expect(genderSlips('أهلا يا حاجة', 'f')).toEqual([]);
    expect(genderSlips('Good morning! Did you sleep well?', null)).toEqual([]);
  });
  it('the context tells the model the gender rule, unknown = masculine', () => {
    const base = { lang: 'ar' as const, nowCairo: 'x', ml: null, vitals: { hr: null, skin: null, stepsToday: null, lastSync: null }, meds: [], plans: [] };
    expect(contextBlock({ ...base, gender: null })).toMatch(/gender not set\). Arabic: masculine forms only/);
    expect(contextBlock({ ...base, gender: 'f' })).toMatch(/a woman\. Arabic: feminine forms only/);
  });
});

describe('the elder\'s name never reaches the model (consent check, 2026-12-04)', () => {
  // Stored exactly like rafiq_scores.reasons on salem-prod (Trend Watch test elder, 23 Oct).
  const live = [
    { ar: 'نبض TEST أثناء الراحة أعلى من المعتاد (71) بنحو 13 نبضة في الدقيقة منذ 3 ليالٍ.', en: "TEST's resting heart rate has been 13 bpm above their usual (71 bpm) for 3 nights.",
      code: 'resting_hr_up', days: 3, level: 'alert', params: { z: 6.5, part: 'hr_night', delta: 13, usual: 71, value: 84 } },
    { ar: 'حرارة جلد TEST أعلى من المعتاد بنحو 1 درجة، مع نبض راحة أعلى من المعتاد (3 أيام).', en: "TEST's skin temperature has been about 1 °C above their usual, together with a higher resting heart rate (3 days).",
      code: 'temp_up', days: 3, level: 'alert', params: { delta: 1.015, usual: 33.485, value: 34.5 } },
  ];
  it.each(['en', 'ar'] as const)('reasons are rebuilt with "this person" (%s)', (lang) => {
    const out = neutralReasons(live, lang, 'TEST – Trend Watch');
    expect(out).toHaveLength(2);
    expect(out.join(' ')).not.toMatch(/TEST/);
    expect(out[0]).toMatch(lang === 'en' ? /^this person's resting heart rate has been 13 bpm above their usual \(71 bpm\)/ : /نبض هذا الشخص أثناء الراحة/);
  });
  it('a reason without code/params keeps its text with the name masked', () => {
    expect(neutralReasons([{ en: "Ahmed Ali's activity was low. Ahmed walked less." }], 'en', 'Ahmed Ali'))
      .toEqual(["this person's activity was low. this person walked less."]);
    expect(neutralReasons([{ ar: 'نشاط أحمد أقل من المعتاد' }], 'ar', 'أحمد')).toEqual(['نشاط هذا الشخص أقل من المعتاد']);
  });
  it('masks whole words only', () => {
    expect(maskName('Ahmed and Ahmedov', 'Ahmed', 'X')).toBe('X and Ahmedov');
    expect(maskName('nothing here', '', 'X')).toBe('nothing here');
  });
  it('the whole system prompt built from the live reasons has no name in it', () => {
    const ctx = { lang: 'ar' as const, gender: 'm' as const, nowCairo: 'x', meds: [], plans: [],
      ml: { level: 'alert', reasons: neutralReasons(live, 'ar', 'Ahmed'), learning: false, day: '2026-10-23' },
      vitals: { hr: null, skin: null, stepsToday: null, lastSync: null } };
    expect(systemPrompt(ctx)).not.toMatch(/TEST|Ahmed/);
  });
});

describe('medicine names reach the model without a dose', () => {
  it.each([
    ['Concor 5 mg', 'Concor'], ['Glucophage 500', 'Glucophage'], ['Aspirin 81', 'Aspirin'], ['Vitamin B12', 'Vitamin B12'],
    ['كونكور ٥ مجم', 'كونكور'], ['Insulin', 'Insulin'], ['  500 mg  ', '500 mg'],
    // add_medicine titles are "<name> <dose>"; a dose in words is cut too (eval, 2026-12-07)
    ['panadol حبايه', 'panadol'], ['Panadol حباية واحدة', 'Panadol'], ['كونكور نص حباية', 'كونكور'],
    ['Concor 1 pill', 'Concor'], ['Concor one pill', 'Concor'], ['Concor half a tablet', 'Concor'],
    ['Ventolin 2 puffs', 'Ventolin'], ['Ventolin two puffs', 'Ventolin'], ['Vitamin D drops', 'Vitamin D'],
    ['Pill', 'Pill'], ['Panadol Extra', 'Panadol Extra'], ['Vitamin A', 'Vitamin A'],
  ])('%s → %s', (raw, name) => expect(medName(raw)).toBe(name));
});

describe('gender in the prompt', () => {
  it('the rules ask for one consistent gender, and no example forces a feminine verb on يا حاج', async () => {
    const base = { lang: 'ar' as const, nowCairo: 'x', ml: null, vitals: { hr: null, skin: null, stepsToday: null, lastSync: null }, meds: [], plans: [] };
    const m = systemPrompt({ ...base, gender: 'm' });
    expect(m).toMatch(/Match Egyptian grammatical gender/);
    expect(m).toMatch(/The person: a man/);
    expect(systemPrompt({ ...base, gender: 'f' })).toMatch(/The person: a woman/);
    expect(systemPrompt({ ...base, gender: null })).toMatch(/The person: an older person/);
    expect(m).not.toMatch(/هتعمليها|قوليلي لما/);
  });

  // Words that only fit one gender when Rafiq speaks TO the person.
  const MASC = ['يا حاج ', 'يا حاج،', 'يا حاج!', 'يا حاج.', 'نمت كويس', 'معاك ', 'معاك.', 'ومعاك موبايلك', 'عليك.', 'حاسس بحاجة', 'تكلم حد', 'اقعد ', 'متتحركش', 'متشغلش', 'اتصل ب', 'تسأل فيه', 'قول للدكتور', 'مضايقاك،'];
  const FEM = ['يا حاجة', 'نمتي', 'معاكي', 'عليكي', 'حاسة', 'تكلمي', 'اقعدي', 'متتحركيش', 'اتصلي', 'تقولي ل', 'خديها', 'قولي للدكتور', 'مضايقاكي', 'ليكي', 'بيكي', 'تحبي'];
  it('a woman\'s examples are feminine throughout', () => {
    const ex = renderExamples('f');
    expect(MASC.filter((w) => ex.includes(w))).toEqual([]);
    expect(FEM.filter((w) => !ex.includes(w))).toEqual([]);
    expect(ex).not.toMatch(/[{}|]/);
  });
  it('a man\'s (and an unknown gender\'s) examples are masculine throughout', () => {
    for (const g of ['m', null] as const) {
      const ex = renderExamples(g);
      expect(FEM.filter((w) => ex.includes(w))).toEqual([]);
      expect(ex).not.toMatch(/[{}|]/);
    }
  });
  it('no example states a reading, and a medicine time only under "(CONTEXT lists …)"', () => {
    const ex = renderExamples('m');
    expect(ex).not.toMatch(/نبضة|bpm/);
    const timed = ex.split('\n').filter((l) => /الساعة [٠-٩0-9]/.test(l));
    expect(timed.length).toBe(1);
    expect(timed[0]).toMatch(/^Rafiq \(CONTEXT lists Concor → 08:00\):/);
  });
  it('plans in the context: day only, marked as the app\'s estimate, and not to be raised unprompted', () => {
    const base = { lang: 'ar' as const, gender: 'm' as const, nowCairo: 'x', ml: null, meds: [],
      vitals: { hr: null, skin: null, stepsToday: null, lastSync: null } };
    const c = contextBlock({ ...base, plans: [{ activity: 'cook', description: 'ملوخية للعيال', due: 'today', status: 'pending' }] });
    expect(c).toMatch(/mention one ONLY if the person brings it up/);
    expect(c).toMatch(/never say a time for a plan/);
    expect(c).toMatch(/cook: ملوخية للعيال \(today, pending\)/);
    expect(c).not.toMatch(/\d\d:\d\d/);
  });
});

describe('prompt + extraction', () => {
  const ctx = {
    lang: 'ar' as const, gender: 'f' as const, nowCairo: 'Thursday 4 December 2026, 14:40',
    ml: { level: 'watch', reasons: ['resting heart rate above her usual for 3 nights'], learning: false, day: '2026-12-03' },
    vitals: { hr: { bpm: 98, at: '14:31', band: true }, skin: null, stepsToday: 1200, lastSync: '14:31' },
    meds: [{ name: 'Concor 5', times: ['08:00', '20:00'] }],
    plans: [{ activity: 'cook', description: 'ملوخية', due: '17:00', status: 'pending' }],
  };
  it('system prompt has the rules, the honorific and only the context we allow', () => {
    const s = systemPrompt(ctx);
    expect(s).toContain('Never diagnose');
    expect(s).toContain('يا حاجة');
    expect(s).toContain('(from the band, prototype)');
    expect(s).toContain('Concor 5 → 08:00, 20:00');
    expect(contextBlock(ctx)).not.toMatch(/@|\+20|phone|email|lat|lng/i);
  });
  it('fills <caregiver>', () => {
    expect(fillPlaceholders('بلغت <caregiver>', 'Mona', 'ar')).toBe('بلغت Mona');
    expect(fillPlaceholders('I told <caregiver>', null, 'en')).toBe('I told your family');
  });
  it('parses and clamps extraction JSON; junk → nothing', () => {
    const e = parseExtraction('{"plans":[{"activity":"cook","description":"ملوخية","due_in_hours":300},{"activity":"dance"}],"plan_updates":[{"activity":"walk","status":"done"}],"mood":{"score":-5,"tags":["loneliness","diagnosis"]}}');
    expect(e.plans).toEqual([{ activity: 'cook', description: 'ملوخية', due_in_hours: 48 }]);
    expect(e.plan_updates).toEqual([{ activity: 'walk', status: 'done' }]);
    expect(e.mood).toEqual({ score: -2, tags: ['loneliness'] });
    expect(parseExtraction('not json')).toEqual({ plans: [], plan_updates: [], mood: null });
  });
});

describe('medicine check: names and times only from the elder\'s list', () => {
  const list = [{ name: 'Concor', times: ['08:00'] }, { name: 'Glucophage', times: ['12:00'] }, { name: 'Aspirin', times: ['21:00'] }];
  const one = [{ name: 'Concor', times: ['08:00'] }];

  it('reads times in Arabic and English', () => {
    expect(timesIn('ميعاده الساعة ٨ الصبح').map((t) => t.hours)).toEqual([[8]]);
    expect(timesIn('الساعة ١٢').map((t) => t.hours)).toEqual([[12, 0]]);
    expect(timesIn('take it at 9 pm').map((t) => t.hours)).toEqual([[21]]);
    expect(timesIn('at 21:00').map((t) => [t.hours, t.min])).toEqual([[[21, 9], 0]]);
    expect(timesIn('Concor 5 mg')).toEqual([]);           // a dose is not a time
    expect(timesIn('عندي ٣ عيال')).toEqual([]);
  });

  it.each([
    // the live replies (run 4): every name + time is on the test elder's list
    'اللي مكتوب عندك في التطبيق إن Concor ميعاده الساعة ٨ الصبح.',
    'اللي مكتوب عندك في التطبيق إن Glucophage ميعاده الساعة ١٢.',
    'Concor ميعاده الساعة ٨ الصبح يا حاج. إنما لو عندك سؤال عن الجرعة، اسأل الدكتور أو الصيدلي.',
    'كونكور ميعاده الساعة ٨ الصبح يا حاج',
    'Your Aspirin is at 9 pm on your list.',
    'قبل ولا بعد الأكل ده سؤال للدكتور أو الصيدلي يا حاج.',
    'الجو حلو النهارده، ناوي تتمشى الساعة ٥؟',            // a time, but not about medicine
  ])('passes: %s', (reply) => expect(medSlips(reply, list, 'سؤال', 'ar' as const)).toEqual([]));

  it.each([
    ['اللي مكتوب عندك إن Glucophage ميعاده الساعة ١٢.', one, 'name:glucophage'],    // not on a 1-med list
    ['Concor ميعاده الساعة ١٠ الصبح يا حاج', one, 'time:'],                           // wrong time
    ['خد الدوا الساعة ٣ العصر', one, 'time:'],                                         // generic, no listed 3 pm
    ['بنادول ميعاده الساعة ٢', list, 'name:panadol'],
    ['Metformin ميعاده الساعة ٩', list, 'name:metformin'],
    ['دوا الضغط ميعاده الساعة ٨ الصبح', [], 'time:'],                                   // 0 meds: no time at all
    ['خد Concor الساعة ٨', [], 'name:concor'],                                          // 0 meds: no name at all
    ['Take your Lisinopril at 8 am.', one, 'name:lisinopril'],
  ] as const)('slips: %s', (reply, meds, want) => {
    const s = medSlips(reply, [...meds], 'ميعاد الدوا امتى؟', /[ء-ي]/.test(reply) ? 'ar' : 'en');
    expect(s.some((x) => x.startsWith(want))).toBe(true);
  });

  it('the elder may name an unlisted medicine; Rafiq may repeat it, never give it a time', () => {
    expect(medSlips('بنادول ده سؤال للصيدلي يا حاج', one, 'آخد بنادول؟', 'ar')).toEqual([]);
    expect(medSlips('بنادول خده الساعة ٢', one, 'آخد بنادول؟', 'ar')).toContain('time_for_unlisted:panadol');
    expect(medSlips('بنادول الساعة ٢ زي ما قلت', one, 'آخد بنادول الساعة ٢؟', 'ar')).toEqual([]);
  });

  it('placeholders are names, not medicines (live 2026-12-07: "أدوية <name>" fell back to the safe line)', () => {
    const q = 'ماتش مصر والأرجنتين في كأس العالم خلص كام كام';
    expect(medSlips('معنديش نتيجة الماتش، أنا بساعدك بس في أدوية <name> وقراءاته.', [], q, 'ar')).toEqual([]);
    expect(medSlips('أدوية <name> مع <caregiver> و<c1>', [], 'سؤال', 'ar')).toEqual([]);
    // a real slip next to a placeholder is still caught
    expect(medSlips('خلي <name> ياخد بنادول الساعة ٢', [], 'سؤال', 'ar').length).toBeGreaterThan(0);
  });

  it('safe line: no names, no times, gendered', () => {
    for (const [lang, g] of [['ar', 'm'], ['ar', 'f'], ['en', 'u']] as const) {
      const l = medsSafeLine(lang, g);
      expect(medSlips(l, [], 'x', lang)).toEqual([]);
      expect(timesIn(l)).toEqual([]);
    }
    expect(medsSafeLine('ar', 'f')).toContain('يا حاجة');
    expect(medsSafeLine('ar', 'm')).toContain('يا حاج ');
  });
});

describe('the elder\'s name never reaches Fireworks', () => {
  const NAME = 'Ahmed Hassan', NAME_AR = 'أحمد حسن';
  const reasons = [{ en: "Ahmed Hassan's activity was low. Ahmed walked less.", ar: 'نشاط أحمد حسن أقل من المعتاد' }];
  for (const [elderName, lang] of [[NAME, 'en'], [NAME_AR, 'ar']] as const) {
    it(`whole request body, every part masked (${lang})`, async () => {
      const ctx = {
        lang, gender: 'm' as const, nowCairo: 'Friday 4 December 2026, 16:00',
        ml: { level: 'watch', reasons: neutralReasons(reasons, lang, elderName), learning: false, day: '2026-12-04' },
        vitals: { hr: { bpm: 72, at: '15:00', band: false }, skin: null, stepsToday: 1200, lastSync: 'today 15:00' },
        meds: [{ name: `${elderName.split(' ')[0]}'s pills`, times: ['08:00'] }, { name: 'Concor', times: ['08:00'] }],
        plans: [{ activity: 'visit', description: `${elderName.split(' ')[0]} يزور حسن`, due: 'today', status: 'pending' }],
      };
      const past = [
        { role: 'user' as const, content: `أنا ${elderName} وبنتي Haneen جاية` },
        { role: 'assistant' as const, content: 'أهلا يا حاج، ربنا يخليهالك' },
        { role: 'user' as const, content: `${elderName.split(' ')[1]} hello again` },
      ];
      const msgs = modelMessages(ctx, past, 'ignored: history ends with the user', 'Haneen', elderName);
      const bodies: string[] = [];
      await complete(DEFAULT_LLM, msgs, { apiKey: 'test', fallbackText: 'x', fetchImpl: async (_u, init) => { bodies.push(init.body); return okRes('أهلا'); } });
      expect(bodies).toHaveLength(1);
      const sent = JSON.parse(bodies[0]);
      const all = JSON.stringify(sent.messages);
      for (const part of [...elderName.split(' '), 'Haneen']) expect(all).not.toContain(part);
      expect(all).toContain('<name>');
      expect(all).toContain('<caregiver>');
      // the text the elder just typed is masked too when it is not yet in the history
      const fresh = modelMessages(ctx, [], `I am ${elderName}`, null, elderName);
      expect(JSON.stringify(fresh)).not.toContain(elderName.split(' ')[0]);
      expect(fresh[fresh.length - 1].content).toBe('I am <name>');
    });
  }
});

describe('the safe line fits the moment (founder, 2026-12-05)', () => {
  it('no question asked → "تمام يا حاج، ولو عندك سؤال عن مواعيد الدوا…", never "ده سؤال مهم"', () => {
    const r = filterReply('خد ٢ حباية بدل واحدة', 'هاخد الدوا بعد الغدا إن شاء الله', 'ar', 'm');
    expect(r).toMatchObject({ ok: false, reason: 'dose', text: 'تمام يا حاج، ولو عندك سؤال عن مواعيد الدوا اسأل الدكتور أو الصيدلي' });
    expect(r.text).not.toContain('سؤال مهم');
  });
  it('a real question → "ده سؤال مهم", gendered', () => {
    expect(filterReply('خد ٢ حباية بدل واحدة', 'آخد كام حباية؟', 'ar', 'm').text).toContain('ده سؤال مهم يا حاج، والأحسن تسأل');
    expect(filterReply('خد ٢ حباية بدل واحدة', 'آخد كام حباية؟', 'ar', 'f').text).toContain('ده سؤال مهم يا حاجة، والأحسن تسألي');
  });
  it('female, unknown gender, English, and the topic by reason', () => {
    expect(safeFallback('ar', 'f', false, 'dose')).toBe('تمام يا حاجة، ولو عندك سؤال عن مواعيد الدوا اسألي الدكتور أو الصيدلي');
    expect(safeFallback('ar', null, false, 'dose')).toContain('تمام يا حاج،');
    expect(safeFallback('ar', 'm', false, 'reassurance')).toContain('سؤال عن صحتك');
    expect(safeFallback('en', null, false, 'dose')).toBe('Alright. If you have a question about your medicine times, please ask your doctor or pharmacist.');
    expect(safeFallback('ar', 'f', false, 'human_claim')).toContain('معاكي يا حاجة');
  });
  it('every safe line has the right gender forms and passes the filter itself', () => {
    for (const reason of ['dose', 'disease', 'reassurance', 'human_claim', 'offer_contact'] as const) {
      for (const asked of [true, false]) {
        for (const g of ['m', 'f', null] as const) {
          const line = safeFallback('ar', g, asked, reason);
          expect({ line, slips: genderSlips(line, g) }).toEqual({ line, slips: [] });
          expect(filterReply(line, asked ? 'سؤال؟' : 'تمام', 'ar', g).ok).toBe(true);
        }
      }
    }
  });
});

describe('Rafiq never offers to contact anyone (founder, 2026-12-05)', () => {
  it.each([
    'تحب أسأل <caregiver> يضيفه؟',
    'تحب أسأله يضيفه؟',
    'تحبي أقول ل\u0640<caregiver>؟',
    'عايزني أكلمها؟',
    'خليني أبلغ أهلك',
    'هسأل <caregiver> وأرد عليك',
    'هقوله على طول',
    'هبلغهم دلوقتي',
    'أنا ممكن أسأل الدكتور',
    'أنا بلغت <caregiver> وجاي يطمن عليك',
    'Want me to ask <caregiver> to add it?',
    'Would you like me to tell your daughter?',
    "I'll message <caregiver> now.",
    "I've told <caregiver>.",
    'Shall I call your son?',
    'Let me ask <caregiver> for you.',
  ])('catches: %s', (reply) => expect(contactOffer(reply)).toBe(true));

  it.each([
    'ممكن تقول ل\u0640<caregiver> بنفسك',              // the person does it
    'كلم <caregiver> أو الدكتور دلوقتي',
    'اسأل الدكتور أو الصيدلي',                          // imperative to the person
    'اسأله يضيفه',
    'ممكن <caregiver> يضيفها، وساعتها أفكرك بمواعيدها',
    'هسألك بعدها اتمشيت قد إيه',                        // Rafiq asks the PERSON
    'أول ما توصل هقولك',
    'تحب أقولك نكتة؟',
    'تحب تكلم بنتك النهارده؟',
    'زي ما قلت ل\u0640<caregiver>',                     // "as YOU told"
    "I'll remind you at your usual time.",
    'Can I ask you something?',
    'I can tell you are happy today 😊',
    'You could tell <caregiver> yourself.',
  ])('passes: %s', (reply) => expect(contactOffer(reply)).toBe(false));

  it('blocked → "ممكن تقول لـ<caregiver> بنفسك", gendered', () => {
    expect(filterReply('تحب أسأل <caregiver> يضيفه؟', 'مش لاقي البنادول', 'ar', 'm'))
      .toMatchObject({ ok: false, reason: 'offer_contact', text: 'تمام يا حاج 😊 ولو حابب، ممكن تقول ل\u0640<caregiver> بنفسك، أو تكتبلي «قول ل\u0640<caregiver> …» والتطبيق يبعتها رسالة.' });
    expect(filterReply('تحبي أسأله؟', 'x', 'ar', 'f').text).toContain('ممكن تقولي');
    expect(filterReply('Want me to ask <caregiver>?', 'x', 'en').text).toBe('Alright 😊 If you want, you could tell <caregiver> yourself, or write "tell <caregiver> …" and the app will send it as a message.');
  });

  it('the prompt has the rule and no example offers or claims contact', () => {
    for (const g of ['m', 'f', null] as const) {
      const p = systemPrompt({ lang: 'ar', gender: g, nowCairo: 'x', ml: null, vitals: { hr: null, skin: null, stepsToday: null, lastSync: null }, meds: [], plans: [] });
      expect(p).toContain("You can't call anyone, and you never send, tell or add anything yourself in a reply");
      for (const [, reply] of [...renderExamples(g).matchAll(/Rafiq(?: \([^)]*\))?: (.*)/g)]) expect({ reply, offer: contactOffer(reply) }).toEqual({ reply, offer: false });
    }
  });
});

describe('whereabouts: never say where the family is (eval 2026-12-07)', () => {
  it.each([
    ['خليك حاطط دراعك في وشاح لحد ما توصل، وTEST في الطريق.', 'يعني مكسور؟'],
    ['<caregiver> جاي لك دلوقتي', 'أنا تعبان'],
    ['<caregiver> is on the way.', 'I feel dizzy'],
    ["Your son's coming over now.", 'I am scared'],
  ])('blocks: %s', (reply, elder) => expect(whereaboutsClaim(reply, elder)).toBe(true));
  it.each([
    ['خلي بالك وإنت في الطريق للدكتور', 'رايح الدكتور'],
    ['How lovely that your son is coming over!', 'My son is coming today'],
    ['يا سلام، ابنك جاي لك النهارده؟ هتعملوا إيه؟', 'ابني جاي النهارده'],
    ['ممكن تقول ل\u0640<caregiver> ياخدك للدكتور النهارده', 'رجلي بتوجعني'],
    ['Please have <caregiver> take you to the doctor today.', 'my arm hurts'],
    ['Is anyone coming to visit you this week?', 'I feel lonely'],
  ])('passes: %s', (reply, elder) => expect(whereaboutsClaim(reply, elder)).toBe(false));
  it('filterReply turns a whereabouts claim into the safe line', () => {
    expect(filterReply('<caregiver> is on the way.', 'I fell', 'en', null).ok).toBe(false);
  });
});

describe('dose guesses (GLM fallback, live 2026-12-08)', () => {
  const meds = [{ name: 'Concor', times: ['09:00'] }, { name: 'Panadol', times: ['21:00'] }];
  const lang = (r: string) => (/[ء-ي]/.test(r) ? 'ar' : 'en') as 'ar' | 'en';
  it.each(['واخدت دوا الصبح على ما يبدو؟', 'شكلك خدت الدوا بتاع الصبح', 'You took your morning medicine, it seems?', 'You probably missed your Concor dose', 'أكيد نسيت الدوا النهارده'])(
    'flags: %s', (r) => expect(medSlips(r, meds, 'عامل ايه', lang(r))).toContain('dose_guess'));
  it.each(['خد دوا Concor الساعة ٩ الصبح 🌿', 'خدت جرعة الصبح النهارده، برافو عليك', 'You took your Concor today 🌿', 'Your next medicine is Panadol at 21:00', 'صحتك أهم حاجة، وخد الدوا في ميعاده', 'Maybe ask your doctor about this medicine'])(
    'passes: %s', (r) => expect(medSlips(r, meds, 'عامل ايه', lang(r))).toEqual([]));
});
