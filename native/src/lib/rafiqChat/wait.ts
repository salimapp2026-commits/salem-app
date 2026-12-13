// How long the app waits for Rafiq (a plain module: tested without the app's env).
export const TIMEOUT_MS = 30_000;
/** A meal plan for a week or a month takes longer (the server writes a month as four weeks at
 *  once, and stops itself well under 150 s). Words about a plan, or numbers (the weight and
 *  height that come right before a plan), get the longer wait. */
export const PLAN_MS = 150_000;
export function waitFor(text: string): number {
  return /نظام|جدول|برنامج|خط[ةه]|رجيم|ريجيم|دايت|[اأ]سبوع|شهر|وجبات|plan|diet|meal|week|month|[0-9٠-٩]/i.test(text) ? PLAN_MS : TIMEOUT_MS;
}
