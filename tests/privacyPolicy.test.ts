import { describe, expect, it } from 'vitest';
import { POLICY, PRIVACY_VERSION } from '../native/src/lib/privacyPolicy';

const all = (lang: 'en' | 'ar') => POLICY.map((s) => [s[lang].h, ...s[lang].p].join('\n')).join('\n');

describe('privacy policy text (RELEASE RULE: only what ships)', () => {
  it('every section has English and Arabic with the same number of points', () => {
    for (const s of POLICY) {
      expect(s.en.p.length).toBe(s.ar.p.length);
      expect(s.ar.h).toMatch(/[؀-ۿ]/);
    }
  });
  it('has a version that is a date', () => expect(PRIVACY_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/));
  it('no voice messages until the app has a mic', () => {
    expect(all('en')).not.toMatch(/voice (message|recording|note)|recordings?\b/i);
    expect(all('ar')).not.toMatch(/تسجيل(ات)? صوت|رسايل صوتية/);
  });
  it('the retention promise is for written text only, as in the in-chat consent', () => {
    expect(all('en')).toContain("doesn't keep written text");
    expect(all('en')).not.toMatch(/doesn't keep (your )?(photos|images|anything)/i);
  });
  it('names the real providers and never claims there is no messaging', () => {
    expect(all('en')).toMatch(/Supabase/);
    expect(all('en')).toMatch(/OneSignal/);
    expect(all('en')).toMatch(/Fireworks AI/);
    expect(all('en')).not.toMatch(/Firebase|no (family )?messaging/i);
    expect(all('en')).toMatch(/no in-app voice calls/);
  });
  it('photo readings: never a diagnosis, never "normal"', () => {
    expect(all('en')).toMatch(/not a diagnosis/);
    expect(all('en')).toMatch(/never says a result is normal/);
  });
});
