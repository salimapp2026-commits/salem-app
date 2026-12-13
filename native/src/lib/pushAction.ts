// What a tap on a push means (App.tsx). Pure — no imports — tested in
// tests/pushAction.test.ts.
//
// A medicine reminder (step32e) carries the dose's event_id and three buttons:
//   Taken → the dose is done · Not yet → again in 15 min · Later → again in 60 min
// A tap on the reminder itself opens the elder home, where the dose can be answered.
// A "missed dose" push to the primary caretaker (step32f) opens their home, where
// today's doses are. Rafiq's check-in (step32j) opens the Rafiq chat; the low-mood
// notice to the family opens their home. A meal reminder's "Ask Rafiq for the recipe"
// (step35c) opens the Rafiq chat with «وصفة <meal>». Every other push opens that role's alerts.

export type PushTap = { source_kind?: string; event_id?: number | string | null; kind?: string; screen?: string; meal?: string };

export type PushAction =
  | { kind: 'dose_done'; eventId: number }
  | { kind: 'dose_snooze'; eventId: number; snooze: 'not_yet' | 'later' }
  | { kind: 'open_home' }
  | { kind: 'open_rafiq' }
  | { kind: 'open_recipe'; ask: string }
  | { kind: 'open_reminders' }
  | { kind: 'open_messages' }
  | { kind: 'open_alerts' };

export function pushAction(data: PushTap | null | undefined, actionId: string | null | undefined): PushAction {
  if (data?.source_kind === 'reminder_missed') return { kind: 'open_home' };
  // Rafiq's check-in and a caregiver's message in Rafiq (step34e) open the Rafiq chat.
  if (data?.source_kind === 'rafiq' && (data.kind === 'checkin' || data.kind === 'relay' || data.screen === 'rafiq-chat')) return { kind: 'open_rafiq' };
  // A message the elder sent through Rafiq, and a medicine the elder added through Rafiq.
  if (data?.source_kind === 'rafiq' && data.kind === 'message') return { kind: 'open_messages' };
  if (data?.source_kind === 'rafiq' && data.kind === 'medicine_added') return { kind: 'open_home' };
  if (data?.source_kind === 'rafiq' && data.kind === 'low_mood') return { kind: 'open_home' };
  if (data?.source_kind !== 'reminder') return { kind: 'open_alerts' };
  // A meal from a Rafiq food plan (step35c): "Ask Rafiq for the recipe" opens the Rafiq chat
  // and asks it; a tap on the reminder itself opens Today's reminders (the meals are there).
  if (data.kind === 'meal') {
    const meal = (data.meal ?? '').trim();
    return actionId === 'recipe' && meal ? { kind: 'open_recipe', ask: recipeAsk(meal) } : { kind: 'open_reminders' };
  }
  const eventId = Number(data.event_id);
  if (!Number.isInteger(eventId) || eventId <= 0) return { kind: 'open_home' };
  if (actionId === 'taken') return { kind: 'dose_done', eventId };
  if (actionId === 'not_yet' || actionId === 'later') return { kind: 'dose_snooze', eventId, snooze: actionId };
  return { kind: 'open_home' };
}

/** What "Ask Rafiq for the recipe" sends: «وصفة <meal>» for Arabic words, "<meal> recipe" otherwise
 *  (supabase/functions/_shared/rafiq_meals.ts recipeAsk says the same). */
export function recipeAsk(meal: string): string {
  const m = meal.trim();
  return /[\u0600-\u06FF]/.test(m) ? `وصفة ${m}` : `${m} recipe`;
}
