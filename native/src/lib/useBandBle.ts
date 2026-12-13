// Starts the Salem Band connection for a signed-in elder (Android) and stops it on sign-out.
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { bucketForRole, useAuthStore } from '@/stores/authStore';
import { startBand, stopBand } from '@/lib/bandBle';

export function useBandBle() {
  const role = useAuthStore((s) => s.role);
  const signedIn = useAuthStore((s) => !!s.user);
  const elder = signedIn && bucketForRole(role) === 'elder';
  useEffect(() => {
    if (Platform.OS !== 'android' || !elder) return;
    void startBand();
    return () => {
      void stopBand();
    };
  }, [elder]);
}
