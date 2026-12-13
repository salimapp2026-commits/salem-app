// rafiq-checkin runs with verify_jwt off: isInternalCall is the only gate.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isInternalCall } from '../supabase/functions/_shared/internalAuth';

const KEY = 'service-role-key-for-tests-0123456789';
const h = (o: Record<string, string>) => ({ get: (n: string) => o[n] ?? o[n.toLowerCase()] ?? null });

describe('isInternalCall', () => {
  it('rejects a stranger: no header, the anon key, a wrong or partial key', () => {
    expect(isInternalCall(h({}), KEY)).toBe(false);
    expect(isInternalCall(h({ Authorization: 'Bearer anon-public-key-xxxxxxxxxxxxxxxx', apikey: 'anon-public-key-xxxxxxxxxxxxxxxx' }), KEY)).toBe(false);
    expect(isInternalCall(h({ Authorization: `Bearer ${KEY.slice(0, -1)}x` }), KEY)).toBe(false);
    expect(isInternalCall(h({ Authorization: `Bearer ${KEY.slice(0, 10)}` }), KEY)).toBe(false);
    expect(isInternalCall(h({ Authorization: 'Bearer ' }), KEY)).toBe(false);
  });
  it('rejects everything when the server has no key', () => {
    expect(isInternalCall(h({ Authorization: 'Bearer ' }), '')).toBe(false);
    expect(isInternalCall(h({}), undefined)).toBe(false);
    expect(isInternalCall(h({ apikey: 'short' }), 'short')).toBe(false);
  });
  it('accepts the service-role key (cron via Vault → _post_edge sends both)', () => {
    expect(isInternalCall(h({ Authorization: `Bearer ${KEY}` }), KEY)).toBe(true);
    expect(isInternalCall(h({ apikey: KEY }), KEY)).toBe(true);
  });
  it('rafiq-checkin checks it before reading the body or the database', () => {
    const src = readFileSync(new URL('../supabase/functions/rafiq-checkin/index.ts', import.meta.url).pathname, 'utf8');
    const serve = src.slice(src.indexOf('Deno.serve('));
    const gate = serve.indexOf('isInternalCall(req.headers, SERVICE_ROLE)');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(serve.indexOf('req.json('));
    expect(gate).toBeLessThan(serve.indexOf('createClient('));
  });
});
