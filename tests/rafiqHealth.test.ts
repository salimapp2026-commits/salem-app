// step35a: the health history in Rafiq — food advice, the diet plan's weight/height question,
// reading a medical paper and the "add this diagnosis?" Yes.
import { describe, expect, it } from 'vitest';
import { medSlips } from '../supabase/functions/_shared/rafiq_meds';
import {
  EMPTY_HEALTH, FOOD_FIX, aboutFood, agreedToHealth, asksDietPlan, cleanFree, fixPlanEnding, healthFromRow, healthLines, measuresAsk, parseMeasures, planTurn, profileWords,
} from '../supabase/functions/_shared/rafiq_health';
import { filterReply } from '../supabase/functions/_shared/rafiqSafety';
import { filedPaper, paperReply, paperSummary, parseVision } from '../supabase/functions/_shared/rafiq_media';
import { askText, doneText, failText, nextAsk } from '../supabase/functions/_shared/rafiq_actions';
import { type RafiqContext, contextBlock, modelMessages } from '../supabase/functions/_shared/rafiq_prompt';

const diabetic = healthFromRow({ conditions: ['diabetes', 'high_bp', 'made_up'], other_conditions: 'خشونة ركبة', allergies: 'الفراولة', weight_kg: 82, height_cm: 168 });

describe('health profile', () => {
  it('keeps only the fixed conditions and clean free text', () => {
    expect(diabetic.conditions).toEqual(['diabetes', 'high_bp']);
    expect(diabetic.allergies).toBe('الفراولة');
    expect(diabetic.weight).toBe(82);
    expect(healthFromRow(null)).toEqual(EMPTY_HEALTH);
    expect(healthFromRow({ weight_kg: 900, height_cm: 20 })).toMatchObject({ weight: null, height: null });
  });
  it('never carries the depression words, from the person or a paper', () => {
    expect(cleanFree('اكتئاب وضغط')).toBe('وضغط');
    expect(cleanFree('Depression, knee pain')).toBe(', knee pain');
    expect(healthFromRow({ other_conditions: 'عنده الاكتئاب' }).other).toBe('عنده');
  });
  it('CONTEXT lines: history, allergies, weight + height, lab marks', () => {
    const l = healthLines(diabetic, [{ test: 'HbA1c', flag: 'high' }], '2026-12-01').join('\n');
    expect(l).toContain('diabetes; high blood pressure; (in their own words) خشونة ركبة');
    expect(l).toContain('Allergies / foods they must avoid (their own words): الفراولة');
    expect(l).toContain('Weight 82 kg, height 168 cm.');
    expect(l).toContain('HbA1c high');
    expect(healthLines(EMPTY_HEALTH).join('\n')).toContain('Health history: nothing entered.');
  });
  it('reaches the model masked, and only when the migration is there', () => {
    const ctx: RafiqContext = {
      lang: 'ar', gender: 'm', nowCairo: 'x', ml: null, vitals: { hr: null, skin: null, stepsToday: null, lastSync: null }, meds: [], plans: [],
      health: { profile: { ...diabetic, allergies: 'حنين قالت الفراولة' }, labs: [], labDay: '' },
    };
    const sent = JSON.stringify(modelMessages(ctx, [], 'ينفع آكل بسبوسة؟', 'حنين', 'أحمد علي'));
    expect(sent).toContain('<caregiver> قالت الفراولة');
    expect(sent).not.toContain('حنين');
    expect(contextBlock({ ...ctx, health: undefined })).not.toContain('Health history');
  });
});

describe('the filter and the history', () => {
  it('names a condition only when it is in the history', () => {
    const reply = 'مع السكري الأفضل تقلل الحلويات يا حاج.';
    expect(filterReply(reply, 'ينفع آكل بسبوسة؟', 'ar', 'm').ok).toBe(false);
    expect(filterReply(reply, 'ينفع آكل بسبوسة؟', 'ar', 'm', profileWords(diabetic)).ok).toBe(true);
    expect(filterReply('With your hypertension, less salt is better.', 'pickles?', 'en', 'm', profileWords(diabetic)).ok).toBe(true);
    expect(filterReply('Your anemia may need more iron.', 'what to eat?', 'en', 'm', profileWords(diabetic)).ok).toBe(false);
  });
  it('never the depression words, even if the person or the history says them', () => {
    const h = profileWords({ ...EMPTY_HEALTH, other: 'depression' });
    expect(filterReply('Food can help with depression.', 'I have depression', 'en', 'm', h).ok).toBe(false);
    expect(filterReply('الاكل ممكن يساعد مع الاكتئاب', 'عندي اكتئاب', 'ar', 'm', h).ok).toBe(false);
  });
  it('real food answers get through (no silent "ask your doctor")', () => {
    const allowed = profileWords(diabetic);
    const good = [
      ['ينفع آكل بسبوسة؟', 'البسبوسة فيها سكر كتير يا حاج، ومع السكر بترفعه بسرعة. لو نفسك فيها، حتة صغيرة قوي بعد الأكل، وبدالها طبق فاكهة صغير زي تفاحة 🍎'],
      ['Can I have pickles with lunch?', 'Pickles are very salty, and salt can push blood pressure up. Better to skip them, or just a small bite now and then. A fresh salad with lemon is a good choice 🥗'],
      ['الفول كويس على الفطار؟', 'الفول فطار مغذي ومشبع يا حاج 😊 بزيت زيتون قليل وليمون، ومن غير ملح كتير، ومعاه خضار.'],
      ['اعملي نظام أكل', 'الفطار: طبق فول صغير بزيت زيتون، رغيف عيش بلدي، خيار وطماطم.\nسناك: تفاحة صغيرة.\nالغدا: طبق خضار مطبوخ، ربع فرخة مشوية، نص كوباية رز.\nسناك: كوباية زبادي من غير سكر.\nالعشا: جبنة قريش وخس ونص رغيف.\nنصيحة: اشرب ميه كتير، قلل الملح والسكر، واتمشى شوية بعد الغدا.\nراجع الكلام ده مع الدكتور.'],
      ['Make me a diet plan', 'Breakfast: a small plate of beans with olive oil, half a loaf of brown bread, cucumber.\nSnack: a small apple.\nLunch: cooked vegetables, grilled chicken, half a cup of rice.\nSnack: a cup of plain yogurt.\nDinner: cottage cheese with salad.\nTips: drink water, less salt and sugar, a short walk after lunch.\nPlease check it with your doctor.'],
    ];
    for (const [q, a] of good) {
      expect(filterReply(a, q, q.match(/[a-z]/i) ? 'en' : 'ar', 'm', allowed), a).toMatchObject({ ok: true });
      expect(medSlips(a, [{ name: 'Concor', times: ['08:00'] }], q, q.match(/[a-z]/i) ? 'en' : 'ar'), a).toEqual([]);
    }
  });
  it('the words that still block a food answer get one named redo (FOOD_FIX), and the fixed wording passes', () => {
    expect(filterReply('الفطار: قرصين طعمية ورغيف.', 'اعملي نظام أكل', 'ar', 'm').ok).toBe(false);
    expect(filterReply('Don\'t skip breakfast, have some beans.', 'diet plan', 'en', 'm').ok).toBe(false);
    expect(FOOD_FIX).toContain('قرصين');
    expect(FOOD_FIX).toContain('don\'t skip');
    expect(filterReply('الفطار: اتنين طعمية ورغيف.', 'اعملي نظام أكل', 'ar', 'm').ok).toBe(true);
    expect(filterReply('A light breakfast every day, with some beans.', 'diet plan', 'en', 'm').ok).toBe(true);
    expect(planTurn('en')).toContain('قرصين');
    for (const t of ['ينفع آكل بسبوسة؟', 'اعملي نظام أكل', 'Is rice good for me?', 'الفطار ايه النهارده']) expect(aboutFood(t), t).toBe(true);
    for (const t of ['قلبي بيدق بسرعة', 'صباح الخير', 'ميعاد الدوا امتى']) expect(aboutFood(t), t).toBe(false);
  });
  it('the plan turn tells the model the words the filter would block', () => {
    const t = planTurn('ar');
    expect(t).toMatch(/never ml, mg/);
    expect(t).toContain('طبيعي');
    expect(t).not.toMatch(/ONE simple day of Egyptian/);
    expect(fixPlanEnding('راجع/راجعي الكلام ده مع الدكتور.', 'f')).toBe('راجعي الكلام ده مع الدكتور.');
    expect(fixPlanEnding('راجع/راجعي الكلام ده مع الدكتور.', null)).toBe('راجع الكلام ده مع الدكتور.');
  });
});

describe('diet plan: weight and height first', () => {
  it('spots a plan request, not a single food question', () => {
    for (const t of ['اعملي نظام أكل', 'عايز نظام غذائي', 'ممكن رجيم؟', 'اكتبلي جدول اكل للاسبوع', 'I want a diet plan', 'Can you make me a meal plan?', 'what should I eat every day'])
      expect(asksDietPlan(t), t).toBe(true);
    for (const t of ['ينفع آكل بسبوسة؟', 'أنا كلت فول', 'Is rice good for me?', 'هعمل ملوخية', 'plan a walk', 'عايز أكلم بنتي', 'عايز آكل كشري', 'I\'ll make a meal for the kids', 'diet coke please'])
      expect(asksDietPlan(t), t).toBe(false);
  });
  it('reads weight and height in Arabic and English', () => {
    expect(parseMeasures('وزني ٨٠ وطولي ١٧٠')).toEqual({ weight: 80, height: 170 });
    expect(parseMeasures('80 كيلو و 165 سم')).toEqual({ weight: 80, height: 165 });
    expect(parseMeasures('٧٥ و ١٦٠')).toEqual({ weight: 75, height: 160 });
    expect(parseMeasures('I weigh 70 kg and I am 1.62 m')).toEqual({ weight: 70, height: 162 });
    expect(parseMeasures('طولي 158')).toEqual({ height: 158 });
    expect(parseMeasures('وزني 92')).toEqual({ weight: 92 });
    expect(parseMeasures('مش عارف')).toEqual({});
    expect(parseMeasures('عندي 3 عيال')).toEqual({});
  });
  it('never reads an age, a duration or a target as a measure', () => {
    expect(parseMeasures('اعملي رجيم لـ 2 أسبوع')).toEqual({});
    expect(parseMeasures('عندي 75 سنة')).toEqual({});
    expect(parseMeasures('عايز أخس 30 كيلو')).toEqual({});
    expect(parseMeasures('عمري 70 ووزني 80')).toEqual({ weight: 80 });
    expect(parseMeasures('I want to lose 10 kg in 3 months')).toEqual({});
  });
  it('the request turn reads only numbers with a word or a unit', () => {
    expect(parseMeasures('اعملي نظام أكل، أنا 80 و 170', false)).toEqual({});
    expect(parseMeasures('اعملي نظام أكل، وزني 80 وطولي 170', false)).toEqual({ weight: 80, height: 170 });
  });
  it('asks only for what is missing, in the right gender', () => {
    expect(measuresAsk('ar', 'f', { weight: true, height: true })).toContain('وزنك وطولك كام');
    expect(measuresAsk('ar', 'f', { weight: true, height: true })).toContain('يا حاجة');
    expect(measuresAsk('ar', 'm', { weight: false, height: true })).toContain('طولك كام');
    expect(measuresAsk('en', null, { weight: true, height: false })).toContain('your weight?');
  });
});

describe('medical papers', () => {
  const raw = (paper: object) => JSON.stringify({ kind: 'medical_paper', medicine_name: null, lab_values: [], paper, describe: null, text: null });
  it('reads the paper: diagnoses the paper writes, medicines, a safe summary', () => {
    const v = parseVision(raw({
      type: 'letter', medicines: ['Glucophage 500', 'Concor'],
      diagnoses: [{ en: 'type 2 diabetes', ar: 'السكر النوع التاني', key: 'diabetes' }, { en: 'depression', ar: 'اكتئاب', key: null }],
      summary_en: 'The doctor follows up type 2 diabetes and asks for a sugar test in a month.', summary_ar: 'الدكتور بيتابع السكر وطالب تحليل بعد شهر.',
    }))!;
    expect(v.kind).toBe('medical_paper');
    expect(v.paper!.diagnoses).toEqual([{ en: 'type 2 diabetes', ar: 'السكر النوع التاني', key: 'diabetes' }]);
    expect(v.paper!.medicines).toEqual(['Glucophage', 'Concor']);   // never a strength
    expect(v.paper!.summary_en).toContain('type 2 diabetes');
  });
  it('drops a summary that reassures or gives a dose', () => {
    const v = parseVision(raw({ type: 'report', medicines: [], diagnoses: [], summary_en: 'Everything is normal, nothing to worry about.', summary_ar: 'خد حبايتين كل يوم' }))!;
    expect(v.paper!.summary_en).toBeNull();
    expect(v.paper!.summary_ar).toBeNull();
  });
  it('a device screen: the reading as shown, never good or bad', () => {
    const v = parseVision(raw({ type: 'device', medicines: [], diagnoses: [], reading: '142 mg/dL', summary_en: null, summary_ar: null }))!;
    const r = paperReply(v.paper!, { lang: 'ar', g: 'f', saved: true, offer: null });
    expect(r).toContain('142 mg/dL');
    expect(r).toContain('مقدرش أقول إذا كانت كويسة ولا لأ');
    expect(r).toContain('قلقانة');
    expect(r).not.toMatch(/طبيعي|normal/);
  });
  it('the reply reads it, says it is saved, and asks before adding to the history', () => {
    const p = parseVision(raw({ type: 'prescription', medicines: ['Concor'], diagnoses: [{ en: 'high blood pressure', ar: 'الضغط العالي', key: 'high_bp' }], summary_en: null, summary_ar: null }))!.paper!;
    const ar = paperReply(p, { lang: 'ar', g: 'm', saved: true, offer: 'الضغط العالي' });
    expect(ar).toContain('دي روشتة يا حاج');
    expect(ar).toContain('الأدوية المكتوبة: Concor');
    expect(ar).toContain('«ضيف دوا»');
    expect(ar).toContain('حفظتها في الملف الطبي');
    expect(ar).toContain('أضيف «الضغط العالي» لتاريخك الصحي؟');
    const fam = paperReply(p, { lang: 'en', g: 'f', saved: false, offer: 'high blood pressure', family: true });
    expect(fam).toContain('<name>\'s health history?');
    expect(fam).not.toContain('add a medicine');
    expect(fam).not.toContain('saved');
    expect(paperSummary(p, 'en')).toBe('This is a prescription. Diagnosis written: high blood pressure. Medicines: Concor');
  });
  it('only a doctor\'s paper is filed', () => {
    const p = (type: string) => parseVision(raw({ type, medicines: [], diagnoses: [] }))!.paper!;
    expect(['prescription', 'letter', 'report'].map((x) => filedPaper(p(x)))).toEqual([true, true, true]);
    expect(['leaflet', 'device'].map((x) => filedPaper(p(x)))).toEqual([false, false]);
  });
  it('only for accounts that agreed to the policy that describes it', () => {
    expect(agreedToHealth({ privacy_version: '2026-12-10' })).toBe(true);
    expect(agreedToHealth({ privacy_version: '2027-01-02' })).toBe(true);
    expect(agreedToHealth({ privacy_version: '2026-12-09' })).toBe(false);
    expect(agreedToHealth({})).toBe(false);
    expect(agreedToHealth(null)).toBe(false);
  });
  it('the Yes read-back and the result', () => {
    const d = { condition: 'high_bp', label: 'الضغط العالي' };
    expect(nextAsk('add_condition', d)).toBe('confirm');
    expect(askText('add_condition', d, 'ar', 'f', [])).toEqual({ confirm: true, text: 'أضيف «الضغط العالي» لتاريخك الصحي يا حاجة؟' });
    expect(askText('add_condition', { ...d, family: true }, 'ar', null, [], 'أحمد').text).toBe('أضيف «الضغط العالي» للتاريخ الصحي بتاع أحمد؟');
    expect(doneText('add_condition', d, 'ar', 'm', '', false)).toContain('بقى في التاريخ الصحي');
    expect(failText('add_condition', 'en')).toContain('Settings → Health history');
  });
});
