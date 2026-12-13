// The camera permission (Android). Since the QR scanner (2026-12-11) the app declares CAMERA,
// and Android then refuses even the phone's own camera app (Rafiq's "Take a photo") until the
// permission is given — so both ask here first. iOS asks by itself when the camera opens.
import { PermissionsAndroid, Platform } from 'react-native';

export async function askCamera(): Promise<boolean> {
  if (Platform.OS === 'ios') return true;
  try {
    const p = PermissionsAndroid.PERMISSIONS.CAMERA;
    if (await PermissionsAndroid.check(p)) return true;
    return (await PermissionsAndroid.request(p)) === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}
