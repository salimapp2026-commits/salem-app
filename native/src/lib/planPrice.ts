// Plan prices by where the person is (founder, 2026-12-11): in Egypt in Egyptian pounds,
// anywhere else in US dollars. EGP follow the launch plan (Family 199 / Plus 349 a month);
// USD follow the Figma plan frames ($4.9 / $9.9).
export type PricedPlan = 'free' | 'family' | 'premium';
export type Currency = 'EGP' | 'USD';

const PRICES: Record<Currency, Record<PricedPlan, number>> = {
  EGP: { free: 0, family: 199, premium: 349 },
  USD: { free: 0, family: 4.9, premium: 9.9 },
};

/** "In Egypt": the phone's clock is on Cairo time or its region is Egypt. */
export function currencyFor(where: { timeZone?: string | null; country?: string | null }): Currency {
  if (where.timeZone === 'Africa/Cairo') return 'EGP';
  if ((where.country ?? '').toUpperCase() === 'EG') return 'EGP';
  return 'USD';
}

export function planPrice(plan: PricedPlan, currency: Currency): number {
  return PRICES[currency][plan];
}

/** "EGP 199" / "$4.9" (free shows "EGP 0" / "$0"). */
export function formatPlanPrice(plan: PricedPlan, currency: Currency): string {
  const n = planPrice(plan, currency);
  return currency === 'EGP' ? `EGP ${n}` : `$${n}`;
}
