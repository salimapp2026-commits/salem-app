// The meals of a Rafiq food plan → reminders with "Ask Rafiq for the recipe" (step35c, founder 2026-12-09).
import { describe, expect, it } from 'vitest';
import { asksRecipe, localToday, planMeals, recipeAsk, scheduleMeals } from '../supabase/functions/_shared/rafiq_meals';
import { doneText, mealsAsk } from '../supabase/functions/_shared/rafiq_actions';
import { aboutFood } from '../supabase/functions/_shared/rafiq_health';
import { filterReply } from '../supabase/functions/_shared/rafiqSafety';
import { pushAction, recipeAsk as appRecipeAsk } from '../native/src/lib/pushAction';

// Real replies from the live check on 2026-12-08 (shortened).
const WEEK_AR = `تمام يا حاج 🌿 ده نظام أسبوع كامل، بسيط ومشبع ومناسب للسكر:

السبت: فطار فول بزيت زيتون وليمون · غدا فراخ مشوية مع أرز وخضار سوتيه · عشا زبادي وطبق سلطة
الأحد: فطار بيضة مسلوقة وجبنة قريش وخيار · غدا سمك مشوي مع بطاطس في الفرن · عشا شوربة عدس
الاتنين: فطار شوفان باللبن وموزة · غدا كبسة فراخ بكمية أرز صغيرة · عشا جبنة وخضار طازة
الثلاثاء: فطار عيش بلدي وجبنة وطماطم · غدا ملوخية بالفراخ وأرز · عشا بيضة مسلوقة وسلطة
الأربعاء: فطار فول وطبق سلطة · غدا كفتة مشوية مع خضار مطبوخة · عشا لبن رايب وموزة
الخميس: فطار زبادي وعيش بلدي وزيتون قليل · غدا عدس بالرز وسلطة · عشا شوربة خضار وجبنة
الجمعة: فطار فول وبيضة · غدا رز بخاري بالفراخ وخضار · عشا سمك تونة وسلطة

سناكس تختار منها: تفاحة أو جوافة أو كوباية لبن أو حتة جبنة أو حفنة لوز صغيرة.
نصايح: اشرب ميه كتير، خلي الخضار في نص الطبق، وقلل السكر والملح والعيش الأبيض.

راجع الكلام ده مع الدكتور.`;
const MONTH_EN = `Here's a food plan for a whole month: 4 different weeks 😊

Week 1
Monday: breakfast foul with olive oil and lemon · lunch grilled chicken with rice and salad · dinner lentil soup with a small piece of bread
Tuesday: breakfast eggs with tomato · lunch baked fish with rice and greens · dinner yoghurt with cucumber

Week 2
Monday: breakfast eggs with tomato and a small bread · lunch lentil soup with a small plate of rice · dinner white cheese with cucumber and olives

Week 4
Sunday: breakfast ful with lemon and bread · lunch oven fish with rice · dinner vegetable soup with a little bread
Snacks to pick from: an apple, a guava.
Tips: grill or bake instead of frying.

Please check it with your doctor.`;
const DAY_EN = `Here's a simple, tasty day for you 🌿

Breakfast: a small plate of foul with olive oil and lemon, half a baladi bread.
Mid-morning: an apple or a small plate of guava.
Lunch: a small plate of rice with grilled chicken or baked fish, and a big salad.
Afternoon: a cup of yogurt, plain, or a handful of nuts.
Dinner: a light bowl of lentil soup with a piece of bread.
Tips: drink water through the day.

Please check it with your doctor.`;

describe('reading the meals out of a plan', () => {
  it('a week: 7 days × breakfast, lunch, dinner; snacks and tips are not meals', () => {
    const m = planMeals(WEEK_AR);
    expect(m).toHaveLength(21);
    expect(m[0]).toEqual({ week: 1, weekday: 6, slot: 'breakfast', title: 'فول بزيت زيتون وليمون' });
    expect(m[1].title).toBe('فراخ مشوية مع أرز وخضار سوتيه');
    expect(new Set(m.map((x) => x.weekday)).size).toBe(7);
    expect(m.some((x) => /سناكس|نصايح|تفاحة/.test(x.title))).toBe(false);
  });
  it('a month: the week headers carry over', () => {
    const m = planMeals(MONTH_EN);
    expect(m.filter((x) => x.week === 1)).toHaveLength(6);
    expect(m.filter((x) => x.week === 2)).toHaveLength(3);
    expect(m.filter((x) => x.week === 4)[0]).toEqual({ week: 4, weekday: 0, slot: 'breakfast', title: 'ful with lemon and bread' });
  });
  it('a day: Breakfast / Lunch / Dinner lines only', () => {
    const m = planMeals(DAY_EN);
    expect(m.map((x) => x.slot)).toEqual(['breakfast', 'lunch', 'dinner']);
    expect(m.every((x) => x.weekday === null)).toBe(true);
  });
  it('a chat reply with no plan in it gives nothing', () => {
    expect(planMeals('صباح الخير يا حاج 🌿 عامل إيه النهارده؟')).toEqual([]);
  });
});

describe('dates', () => {
  // Wednesday 9 Dec 2026, 22:00 in Cairo → the plan starts Thursday 10 Dec
  const evening = { date: '2026-12-09', weekday: 3, hour: 22 };
  it('day names go to the next such day from tomorrow; week N of a month 7·(N−1) days later', () => {
    const s = scheduleMeals(planMeals(WEEK_AR), evening);
    expect(s).toHaveLength(21);
    expect(s[0]).toEqual({ date: '2026-12-10', slot: 'breakfast', title: 'زبادي وعيش بلدي وزيتون قليل' });   // Thursday
    expect(s.find((x) => x.title === 'فول بزيت زيتون وليمون')?.date).toBe('2026-12-12');                        // Saturday
    expect(s[s.length - 1].date).toBe('2026-12-16');                                                              // Wednesday
    const mo = scheduleMeals(planMeals(MONTH_EN), evening);
    expect(mo.find((x) => x.title === 'ful with lemon and bread')?.date).toBe('2027-01-03');   // week 4's Sunday
  });
  it('early in the morning the plan starts today; a day plan is one day', () => {
    const s = scheduleMeals(planMeals(DAY_EN), { date: '2026-12-09', weekday: 3, hour: 6 });
    expect(s.map((x) => x.date)).toEqual(['2026-12-09', '2026-12-09', '2026-12-09']);
  });
  it('the elder\'s local day comes from their time zone', () => {
    const t = localToday('Africa/Cairo', new Date('2026-12-09T21:30:00Z'));   // 23:30 in Cairo
    expect(t).toEqual({ date: '2026-12-09', weekday: 3, hour: 23 });
    expect(localToday('Not/AZone', new Date('2026-12-09T21:30:00Z')).date).toBe('2026-12-09');
  });
});

describe('the Yes and the recipe button', () => {
  it('Rafiq asks before adding, with the times; the done line names the button', () => {
    const d = { meals: scheduleMeals(planMeals(WEEK_AR), { date: '2026-12-09', weekday: 3, hour: 22 }), days: 7 };
    expect(mealsAsk(d, 'ar', 'f')).toContain('يا حاجة');
    expect(mealsAsk(d, 'ar', 'm')).toContain('٧ يوم'.replace('٧', '7'));
    expect(mealsAsk(d, 'en', 'm')).toMatch(/9 am, 2 pm and 8 pm/);
    expect(mealsAsk({ ...d, family: true }, 'ar', null, 'أحمد')).toContain('موبايل أحمد');
    expect(doneText('add_meals', d, 'ar', 'm', '', false)).toContain('اسأل رفيق عن الطريقة');
    for (const t of [mealsAsk(d, 'ar', 'm'), mealsAsk(d, 'en', 'm'), doneText('add_meals', d, 'en', 'm', '', false)])
      expect(filterReply(t, 'اعملي نظام أكل', t.match(/[a-z]/i) ? 'en' : 'ar', 'm').ok, t).toBe(true);
  });
  it('the push button opens Rafiq with the recipe question; app and server say the same words', () => {
    expect(pushAction({ source_kind: 'reminder', kind: 'meal', event_id: 7, meal: 'سمك مشوي مع أرز' }, 'recipe'))
      .toEqual({ kind: 'open_recipe', ask: 'وصفة سمك مشوي مع أرز' });
    expect(pushAction({ source_kind: 'reminder', kind: 'meal', event_id: 7, meal: 'oven fish with rice' }, 'recipe'))
      .toEqual({ kind: 'open_recipe', ask: 'oven fish with rice recipe' });
    expect(pushAction({ source_kind: 'reminder', kind: 'meal', event_id: 7, meal: 'x' }, null)).toEqual({ kind: 'open_reminders' });
    // a medicine reminder is unchanged
    expect(pushAction({ source_kind: 'reminder', event_id: 7 }, 'taken')).toEqual({ kind: 'dose_done', eventId: 7 });
    for (const m of ['كفتة مشوية', 'pasta with tomato']) expect(appRecipeAsk(m)).toBe(recipeAsk(m));
  });
  it('a recipe question is a food question with a longer reply', () => {
    for (const t of ['وصفة سمك مشوي مع أرز', 'oven fish with rice recipe', 'ازاي اعمل الملوخية', 'how do I make lentil soup']) {
      expect(asksRecipe(t), t).toBe(true);
      expect(aboutFood(t) || asksRecipe(t), t).toBe(true);   // the food redo applies (rafiq-chat)
    }
    for (const t of ['صباح الخير', 'نبضي كام']) expect(asksRecipe(t), t).toBe(false);
  });
});
