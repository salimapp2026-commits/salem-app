/**
 * Keeps a bottom input above the keyboard on Android 16+.
 *
 * The app opts out of edge-to-edge (gradle edgeToEdgeEnabled=false) and relies on
 * windowSoftInputMode=adjustResize. Android 16 ignores that opt-out for apps targeting
 * SDK 36, so the window no longer shrinks and the keyboard covers the composer (seen on
 * the OPPO, 2026-12-07). Older Android still resizes, so this runs only on Android 15+, and
 * even there, once the keyboard has settled, we measure how much of the composer it actually covers and pad
 * exactly that. Where Android already resized, the overlap is 0 and nothing changes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, type View } from 'react-native';

import { needsPad, nextPad } from './keyboardPadMath';

export function useKeyboardPad(): { ref: React.RefObject<View | null>; pad: number } {
  const ref = useRef<View | null>(null);
  const padRef = useRef(0);
  const [pad, setPad] = useState(0);
  const set = useCallback((v: number) => { padRef.current = v; setPad(v); }, []);

  useEffect(() => {
    // Android 15+ only (edge-to-edge enforcement). Older Android resizes the window itself,
    // and measuring there raced that resize and padded twice (Android 13 tablet, 2026-12-07).
    if (!needsPad(Platform.OS, Platform.Version)) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => { if (timer) clearTimeout(timer); };
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const top = e.endCoordinates?.screenY;
      if (typeof top !== 'number' || top <= 0) return;
      // Let any resize settle first, then pad only what is still covered.
      stop();
      timer = setTimeout(() => {
        ref.current?.measureInWindow((_x, y, _w, h) => {
          if (!Number.isFinite(y) || !Number.isFinite(h)) return;
          set(nextPad(padRef.current, y + h, top));
        });
      }, 250);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => { stop(); set(0); });
    return () => { stop(); show.remove(); hide.remove(); };
  }, [set]);

  return { ref, pad };
}
