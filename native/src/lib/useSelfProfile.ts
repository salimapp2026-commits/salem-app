// Shared self-profile query — the name, photo and phone shown on Profile settings and the
// role screens; TanStack Query dedupes the request across components.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';

export type SelfProfile = {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  phone_e164: string | null;
};

export function useSelfProfile() {
  const userId = useAuthStore((s) => s.user?.id);

  return useQuery<SelfProfile | null>({
    // Its own key under ['profile-self', id]: Settings reads more columns, and sharing one
    // cache entry handed Settings a row without them (its switches then saved defaults).
    queryKey: ['profile-self', userId, 'short'],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, display_name, avatar_url, phone_e164')
        .eq('id', userId!)
        .maybeSingle();
      if (error) throw error;
      return data as SelfProfile | null;
    },
  });
}
