// Location for the elder's SOS: when Salem asks, and when the home shows "Turn on location…"
// (native/src/lib/locationRules.ts, used by lib/locationPrompt.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { shouldAskLocation, showLocationLine } from '../native/src/lib/locationRules';

const base = { platform: 'android', isElder: true, permission: 'denied' as const, alreadyAsked: false };

describe('shouldAskLocation', () => {
  it('asks an elder on Android whose location is off, once', () => {
    expect(shouldAskLocation(base)).toBe(true);
    expect(shouldAskLocation({ ...base, alreadyAsked: true })).toBe(false);
  });
  it('never asks caregivers or doctors', () => {
    expect(shouldAskLocation({ ...base, isElder: false })).toBe(false);
  });
  it('not when location is already on, unknown yet, or not Android', () => {
    expect(shouldAskLocation({ ...base, permission: 'granted' })).toBe(false);
    expect(shouldAskLocation({ ...base, permission: null })).toBe(false);
    expect(shouldAskLocation({ ...base, permission: 'unavailable' })).toBe(false);
    expect(shouldAskLocation({ ...base, platform: 'ios' })).toBe(false);
  });
});

describe('showLocationLine', () => {
  it('only for an elder whose location is off', () => {
    expect(showLocationLine({ isElder: true, permission: 'denied' })).toBe(true);
    expect(showLocationLine({ isElder: true, permission: 'granted' })).toBe(false);
    expect(showLocationLine({ isElder: true, permission: null })).toBe(false);
    expect(showLocationLine({ isElder: false, permission: 'denied' })).toBe(false);
  });
});

describe('the words', () => {
  const i18n = readFileSync(new URL('../native/src/lib/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['locPrompt.notNow', 'locPrompt.homeLine', 'locPrompt.homeButton', 'sosLocation.body', 'sosLocation.proLine']) {
    it(`${key} exists in both languages`, () => expect(i18n.split(`'${key}':`).length - 1).toBe(2));
  }
  it('the explanation matches the privacy promise: care circle, never the doctor, never in the background', () => {
    const en = i18n.match(/'sosLocation\.body': '(When you press SOS[^\n]*)',\n/)![1];
    expect(en).toMatch(/care circle/);
    expect(en).toMatch(/never with your doctor/);
    expect(en).toMatch(/Never in the background/);
    expect(en).not.toMatch(/only at that moment/);
    // Live location is a Pro feature (founder, 2026-12-03): the text everyone sees must not promise it.
    expect(en).not.toMatch(/while Salem is open/i);
  });
});
