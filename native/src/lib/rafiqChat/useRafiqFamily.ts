// The caregiver's Rafiq chat card data: rafiq_family_summary (only what the elder shared)
// + whether an urgent alert from the chat is still open. Read-only.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Summary } from './familyCard';

export function useRafiqFamily(elderId: string | undefined) {
  return useQuery<{ summary: Summary | null; openUrgent: boolean }>({
    queryKey: ['rafiq_family', elderId],
    enabled: !!elderId,
    staleTime: 60_000,
    queryFn: async () => {
      const [sum, alerts] = await Promise.all([
        supabase.rpc('rafiq_family_summary', { p_elder: elderId }),
        supabase.from('health_alerts').select('id').eq('elder_id', elderId!).eq('kind', 'rafiq')
          .eq('payload->>source', 'rafiq_chat').is('acknowledged_at', null).is('resolved_at', null)
          .gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1),
      ]);
      return { summary: sum.error ? null : (sum.data as Summary | null), openUrgent: (alerts.data ?? []).length > 0 };
    },
  });
}
