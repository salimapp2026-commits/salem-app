import { expect, it } from 'vitest';
import { dropCleared } from '../native/src/lib/rafiqChat/cleared';

const T = '2026-12-14T02:00:00.000Z';
const t = Date.parse(T);
const store = { msgs: [{ at: t - 1 }, { at: t }, { at: t + 1 }], day: 'd', srvAt: 'x' };

it('a chat deleted on the server goes from the phone too; what came after stays', () => {
  expect(dropCleared(store, T)).toEqual({ msgs: [{ at: t + 1 }], day: 'd', srvAt: 'x' });
});
it('no mark (everyone else), a broken one, or nothing old: the same store, untouched', () => {
  for (const mark of [undefined, null, '', 'soon', 5]) expect(dropCleared(store, mark)).toBe(store);
  const fresh = { msgs: [{ at: t + 5 }] };
  expect(dropCleared(fresh, T)).toBe(fresh);
});
