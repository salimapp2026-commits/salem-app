// Activity trends — Figma "ActivityTrendsScreen" (187:664 caregiver, 187:549 elder). The same
// screen as Heart Rate Trends (app/heart-rate.tsx) in its steps mode: steps added up a half
// hour at a time today and a day at a time for Week / Month.
import { TrendsScreen } from '@/app/heart-rate';

export default function ActivityScreen() {
  return <TrendsScreen metric="steps" />;
}
