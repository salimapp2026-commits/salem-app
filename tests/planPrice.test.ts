import { describe, expect, it } from 'vitest';
import { currencyFor, formatPlanPrice, planPrice } from '../native/src/lib/planPrice';

describe('plan prices by country', () => {
  it('Egypt (Cairo clock or EG region) pays in pounds', () => {
    expect(currencyFor({ timeZone: 'Africa/Cairo', country: 'US' })).toBe('EGP');
    expect(currencyFor({ timeZone: 'Europe/Berlin', country: 'eg' })).toBe('EGP');
  });
  it('anywhere else pays in dollars', () => {
    expect(currencyFor({ timeZone: 'Asia/Riyadh', country: 'SA' })).toBe('USD');
    expect(currencyFor({ timeZone: null, country: null })).toBe('USD');
  });
  it('the prices', () => {
    expect([planPrice('free', 'EGP'), planPrice('family', 'EGP'), planPrice('premium', 'EGP')]).toEqual([0, 199, 349]);
    expect([planPrice('free', 'USD'), planPrice('family', 'USD'), planPrice('premium', 'USD')]).toEqual([0, 4.9, 9.9]);
    expect(formatPlanPrice('family', 'EGP')).toBe('EGP 199');
    expect(formatPlanPrice('premium', 'USD')).toBe('$9.9');
  });
});
