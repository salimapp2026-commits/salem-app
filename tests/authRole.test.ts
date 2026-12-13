// Reading a signed-in user's role (native/src/stores/authStore.ts): an expired session
// that is still refreshing must never look like "no role yet" (→ role-select).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn();
const maybeSingle = vi.fn();

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: () => getSession(), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }), signOut: async () => ({}) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => maybeSingle() }) }) }),
  },
}));
vi.mock('@/lib/oneSignal', () => ({
  forgetThisDevice: vi.fn(),
  logoutOneSignal: vi.fn(),
  requestPushPermission: vi.fn(),
}));
vi.mock('@/lib/shareLocation', () => ({ resetShareLocation: vi.fn() }));
const store = new Map<string, string>();
// authStore resolves it from native/node_modules, so mock that copy.
vi.mock('../native/node_modules/@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => { store.set(k, v); },
    removeItem: async (k: string) => { store.delete(k); },
  },
}));

import { useAuthStore } from '../native/src/stores/authStore';

const USER = { id: 'u1' } as never;
const noSession = { data: { session: null } };
const hasSession = { data: { session: { user: USER } } };
const familyRow = { data: { role: 'family', role_chosen_at: '2026-11-04T18:54:50Z' }, error: null };

async function readRole() {
  const done = useAuthStore.getState().refreshRole();
  await vi.runAllTimersAsync();
  await done;
  return useAuthStore.getState();
}

beforeEach(() => {
  vi.useFakeTimers();
  getSession.mockReset();
  maybeSingle.mockReset();
  useAuthStore.setState({ user: USER, role: null, roleChosen: false, roleReadFailed: false });
});

describe('refreshRole', () => {
  it('waits for the refreshed session, then reads the role', async () => {
    getSession.mockResolvedValueOnce(noSession).mockResolvedValueOnce(noSession).mockResolvedValue(hasSession);
    maybeSingle.mockResolvedValue(familyRow);
    const s = await readRole();
    expect(maybeSingle).toHaveBeenCalledTimes(1); // never read without a session
    expect(s.role).toBe('family');
    expect(s.roleChosen).toBe(true);
    expect(s.roleReadFailed).toBe(false);
  });

  it('a row that never comes back is a failed read, not "no role"', async () => {
    getSession.mockResolvedValue(hasSession);
    maybeSingle.mockResolvedValue({ data: null, error: null });
    const s = await readRole();
    expect(s.roleReadFailed).toBe(true);
    expect(s.roleChosen).toBe(false);
    expect(s.role).toBeNull();
  });

  it('keeps a role it already had when a later read fails', async () => {
    useAuthStore.setState({ role: 'family', roleChosen: true });
    getSession.mockResolvedValue(noSession);
    const s = await readRole();
    expect(s.role).toBe('family');
    expect(s.roleChosen).toBe(true);
    expect(s.roleReadFailed).toBe(false);
  });

  it('stops when the user signs out meanwhile', async () => {
    getSession.mockImplementation(async () => {
      useAuthStore.setState({ user: null });
      return noSession;
    });
    const s = await readRole();
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(s.roleReadFailed).toBe(false);
  });
});

describe('the role this phone already knows (fast start, 2026-12-08)', () => {
  beforeEach(() => store.clear());

  it('a successful read is remembered; the next start opens on it before the server answers', async () => {
    getSession.mockResolvedValue(hasSession);
    maybeSingle.mockResolvedValue(familyRow);
    await readRole();
    expect(store.get('salem_role:u1')).toBe('family');

    useAuthStore.setState({ user: null, role: null, roleChosen: false, roleLoaded: true, bootstrapping: true });
    maybeSingle.mockReset();
    maybeSingle.mockReturnValue(new Promise(() => {}));   // the server never answers
    await useAuthStore.getState().bootstrap();
    const s = useAuthStore.getState();
    expect(s.roleLoaded).toBe(true);
    expect(s.role).toBe('family');
    expect(s.roleChosen).toBe(true);
  });

  it('a missing row is never remembered as "no role"', async () => {
    getSession.mockResolvedValue(hasSession);
    maybeSingle.mockResolvedValue({ data: null, error: null });
    await readRole();
    expect(store.has('salem_role:u1')).toBe(false);
  });

  it('signing out forgets it', async () => {
    store.set('salem_role:u1', 'elder');
    useAuthStore.setState({ user: USER });
    await useAuthStore.getState().signOut();
    expect(store.has('salem_role:u1')).toBe(false);
  });
});
