// The little tag under a band reading (doctor's patient file, and anywhere SourceTag is
// used). Pure, so it is tested without a phone.
//
// Founder, 2026-12-03: band heart rate / SpO2 below the quality threshold says
// "Salem Band · beta" (it used to say "weak signal"). Those are today's Bluetooth readings
// from the beta wrist sensor (step33a stores them at quality 59 and keeps them out of
// Rafiq and Trend Watch); "beta" is honest without sounding like a fault.

/** Mirrors trend_config.band_quality_min. */
export const BAND_QUALITY_MIN = 60;

type ReadingLike = { source?: string | null; kind?: string; quality?: number | null };

/** i18n key of the tag, or null when the reading isn't from the band. */
export function bandTagKey(v: ReadingLike | null | undefined): 'band.source' | 'band.betaTag' | null {
  if (v?.source !== 'band') return null;
  const belowThreshold = (v.kind === 'heart_rate' || v.kind === 'spo2') && (v.quality ?? 0) < BAND_QUALITY_MIN;
  return belowThreshold ? 'band.betaTag' : 'band.source';
}
