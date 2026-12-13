// Realtime channel names must be unique per subscriber. supabase.channel(name) returns the
// EXISTING channel when the name is already in use, and adding .on() to a channel that
// is already subscribed throws ("cannot add postgres_changes callbacks … after
// subscribe()") — the 0.9.4/0.9.5 crash when Rafiq opened while the caregiver home
// (same elder-vitals channel) was still mounted. Every .channel() call goes through this.
let seq = 0;
export function uniqueChannel(base: string): string {
  seq += 1;
  return `${base}#${seq}-${Math.random().toString(36).slice(2, 8)}`;
}
