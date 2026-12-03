// Location for the elder's SOS (founder, 2026-11-30): on the elder's first open of
// the home screen, Salem explains why it wants the location and then shows
// Android's own dialog. If the elder says no, an SOS still goes out without a
// location, and the home screen keeps one small line with a button to the
// phone's settings until location is on.
//
// Asked once per phone: the flag lives under a new key, so elders updating from
// 0.9.2 (who were never asked) see it once too. The home line follows the live
// permission, re-checked whenever Salem comes back to the front (e.g. from the
// phone's settings), not the flag.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  askLocationPermission,
  locationPermission,
  locationRationale,
  type LocationPermission,
} from '@/lib/currentPosition';
import { t } from '@/lib/i18n';
import { shouldAskLocation, showLocationLine } from '@/lib/locationRules';

export const LOCATION_ASKED_KEY = 'salem.locationPrompt.asked.v1';

export function useElderLocation(isElder: boolean) {
  const [permission, setPermission] = useState<LocationPermission | null>(null);
  const prompted = useRef(false);

  const refresh = useCallback(async () => {
    const p = await locationPermission().catch(() => 'unavailable' as const);
    setPermission(p);
    return p;
  }, []);

  // First open: explain, then Android's dialog. Once per phone.
  useEffect(() => {
    if (!isElder || prompted.current) return;
    prompted.current = true;
    void (async () => {
      const p = await refresh();
      const asked = (await AsyncStorage.getItem(LOCATION_ASKED_KEY).catch(() => null)) === '1';
      if (!shouldAskLocation({ platform: Platform.OS, isElder, permission: p, alreadyAsked: asked })) return;
      await AsyncStorage.setItem(LOCATION_ASKED_KEY, '1').catch(() => {});
      const r = locationRationale();
      Alert.alert(r.title, r.body, [
        { text: t('locPrompt.notNow'), style: 'cancel' },
        { text: t('sosLocation.allow'), onPress: () => void askLocationPermission().then(setPermission) },
      ]);
    })();
  }, [isElder, refresh]);

  // Back from the phone's settings (or anywhere): re-check.
  useEffect(() => {
    if (!isElder) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    return () => sub.remove();
  }, [isElder, refresh]);

  return {
    locationOff: showLocationLine({ isElder, permission }),
    openLocationSettings: () => void Linking.openSettings(),
  };
}
