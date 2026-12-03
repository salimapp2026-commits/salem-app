// After the elder confirms SOS, the phone also opens the dialer with the ambulance
// number typed in (founder, 2026-11-21). Opening the dialer (tel:, ACTION_DIAL) needs
// no permission; the elder still presses the green call button. Salem never places
// the call itself: Android does not let apps call emergency numbers directly
// (ACTION_CALL), and it would need CALL_PHONE, which the beta APK doesn't declare.
//
// Pure — no imports — so it is tested without a phone.

/** Egypt's ambulance. Same number as HELP_NUMBERS in lib/rafiqChat/lines.ts. */
export const AMBULANCE_NUMBER = '123';

export const ambulanceDialUrl = (): string => `tel:${AMBULANCE_NUMBER}`;

/** The dialer opens once the alert has gone out and the location has had a moment to
 *  be found while Salem is still in front, but never later than this: a slow or
 *  missing network must not keep the elder from the ambulance. */
export const DIAL_AFTER_MAX_MS = 5_000;

/** Resolves when every promise has settled (fulfilled or rejected), or after `ms`,
 *  whichever comes first. Never rejects. */
export function settledOrAfter(promises: PromiseLike<unknown>[], ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void Promise.allSettled(promises).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
