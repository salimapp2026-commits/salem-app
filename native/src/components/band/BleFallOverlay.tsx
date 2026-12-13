// "Are you OK?" for a fall the Salem Band reported over Bluetooth (fall detection must be on:
// Settings → Salem Band → "Fall detection (prototype)", OFF by default). Same screen as the
// server fall check (FallCheckView). 30 s: "I'm OK" → nothing; "Get help" or no answer →
// raise_band_alert('fall'), a real fall alert to the family, with the position.
import { useEffect, useState } from 'react';
import { Modal } from 'react-native';
import { FallCheckView, type FallCheckState } from '@/components/band/FallCheckOverlay';
import { FALL_SECONDS, fallClose, fallImOk, fallRaise, useBand } from '@/lib/bandBle';
import { t } from '@/lib/i18n';

export function BleFallOverlay() {
  const fall = useBand((b) => b.fall);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (fall?.state !== 'ask') return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [fall?.state]);

  const left = fall ? Math.max(0, FALL_SECONDS - Math.floor((now - fall.receivedAt) / 1000)) : FALL_SECONDS;
  useEffect(() => {
    if (fall?.state === 'ask' && left === 0) void fallRaise();
  }, [fall?.state, left]);

  if (!fall) return null;
  const state: FallCheckState =
    fall.state === 'ask' ? { kind: 'ask', left }
    : fall.state === 'busy' ? { kind: 'busy', left: 0 }
    : { kind: 'done', message: t(fall.state === 'sent' ? 'fall.sent' : fall.state === 'ok' ? 'fall.cancelled' : 'bandBle.fallFailed') };

  return (
    <Modal visible animationType="fade" onRequestClose={() => (fall.state === 'ask' ? fallImOk() : fallClose())}>
      <FallCheckView state={state} onOk={fallImOk} onHelp={() => void fallRaise()} onClose={fallClose} />
    </Modal>
  );
}
