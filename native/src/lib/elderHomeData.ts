// The queries behind the elder home and the caregiver home: the same rows,
// read through row-level security as whoever is signed in (the elder, or a
// caregiver with read-health). Shaped by the pure rules in lib/elderHome.ts.
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { uniqueChannel } from '@/lib/realtime';
import { type DoseEvent, type Member, type Reading, circleCorners, elderStats } from '@/lib/elderHome';

export function startOfToday(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

/** Today's medicine doses for an elder. */
export function useTodayDoses(elderId: string | undefined) {
  return useQuery({
    queryKey: ['elder-home-doses', elderId],
    enabled: !!elderId,
    refetchInterval: 60_000,
    queryFn: async (): Promise<DoseEvent[]> => {
      const from = startOfToday();
      const to = new Date(Date.parse(from) + 86_400_000).toISOString();
      const { data, error } = await supabase
        .from('reminder_events')
        .select('id, scheduled_at, status, responded_at, reminders!inner(title, kind, notes)')
        .eq('elder_id', elderId!)
        .eq('reminders.kind', 'medication')
        .gte('scheduled_at', from)
        .lt('scheduled_at', to)
        .order('scheduled_at', { ascending: true });
      if (error) throw error;
      return ((data ?? []) as unknown as {
        id: number; scheduled_at: string; status: DoseEvent['status']; responded_at?: string | null;
        reminders: { title: string | null; notes?: string | null };
      }[])
        .map((r) => ({
          id: r.id, scheduled_at: r.scheduled_at, status: r.status, title: r.reminders?.title ?? null,
          notes: r.reminders?.notes ?? null, responded_at: r.responded_at ?? null,
        }));
    },
  });
}

/** Heart rate, pressure, steps today and the band badge for an elder. */
export function useElderStats(elderId: string | undefined) {
  // A new reading (e.g. the band's heart rate) refreshes at once (step33d: vitals is in the
  // realtime publication; row-level security still decides who receives it).
  const qc = useQueryClient();
  useEffect(() => {
    if (!elderId) return;
    const channel = supabase
      .channel(uniqueChannel(`elder-vitals-${elderId}`))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'vitals', filter: `elder_id=eq.${elderId}` }, () => {
        qc.invalidateQueries({ queryKey: ['elder-home-stats', elderId] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [elderId, qc]);
  return useQuery({
    queryKey: ['elder-home-stats', elderId],
    enabled: !!elderId,
    // Every minute (was 5): a caregiver's phone gets the band's readings only from the server,
    // and the band saves one a minute (founder, 2026-12-03).
    refetchInterval: 60_000,
    queryFn: async () => {
      const base = () => supabase.from('vitals')
        .select('kind, value_numeric, value_systolic, value_diastolic, captured_at, source').eq('elder_id', elderId!);
      const [hr, bp, steps, band, hc, skin] = await Promise.all([
        base().eq('kind', 'heart_rate').order('captured_at', { ascending: false }).limit(9),
        base().eq('kind', 'blood_pressure').order('captured_at', { ascending: false }).limit(1),
        base().eq('kind', 'steps').gte('captured_at', startOfToday()).limit(2000),
        base().in('source', ['band', 'watch']).order('captured_at', { ascending: false }).limit(1),
        supabase.from('vitals').select('created_at').eq('elder_id', elderId!).eq('source', 'health_connect')
          .order('created_at', { ascending: false }).limit(1),
        base().eq('kind', 'skin_temperature').order('captured_at', { ascending: false }).limit(1),
      ]);
      return elderStats({
        heartRates: (hr.data ?? []) as Reading[],
        pressure: ((bp.data ?? []) as Reading[])[0] ?? null,
        stepsToday: (steps.data ?? []) as Reading[],
        skinTemp: ((skin.data ?? []) as Reading[])[0] ?? null,
        lastBand: ((band.data ?? []) as Reading[])[0] ?? null,
        lastHcSyncAt: ((hc.data ?? []) as { created_at: string }[])[0]?.created_at ?? null,
      }, Date.now());
    },
  });
}

/** The caregiver and the doctor of an elder's circle. */
export function useCircleCorners(elderId: string | undefined) {
  return useQuery({
    queryKey: ['elder-home-circle', elderId],
    enabled: !!elderId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('care_circle_members')
        .select('member_role, profiles:user_id(display_name, phone_e164), care_circles!inner(elder_id)')
        .eq('care_circles.elder_id', elderId!)
        .eq('status', 'active');
      if (error) throw error;
      const members = ((data ?? []) as unknown as { member_role: string; profiles: { display_name: string | null; phone_e164: string | null } | null }[])
        .map((m): Member => ({ member_role: m.member_role, display_name: m.profiles?.display_name ?? null, phone_e164: m.profiles?.phone_e164 ?? null }));
      return circleCorners(members);
    },
  });
}
