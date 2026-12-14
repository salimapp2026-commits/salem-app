// notify-fanout itself, run against a fake database and a fake OneSignal: an SOS goes to
// everyone at the same moment, one failure never stops the others, a failed emergency
// push is tried once more as a plain push, and who sees the location is unchanged.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const RECIPIENTS = [
  { user_id: 'son', member_role: 'primary_caretaker', locale: 'en' },
  { user_id: 'daughter', member_role: 'family', locale: 'en' },
  { user_id: 'doctor', member_role: 'doctor', locale: 'en' },
];
let handler: (r: Request) => Promise<Response>;
let logged: Row[] = [];

const query = (rows: Row[]) => {
  const q: any = { select: () => q, eq: (c: string, v: unknown) => { if (c === 'user_id') q.rows = q.rows.map((r: Row) => ({ onesignal_player_id: `p-${v}`, ...r })); return q; }, in: () => q, rows,
    then: (ok: any, no: any) => Promise.resolve({ data: q.rows, error: null }).then(ok, no) };
  return q;
};
const client = {
  from: (t: string) => query(t === 'push_tokens' ? [{}] : RECIPIENTS.map((r) => ({ ...r, can_read_location: true }))),
  rpc: async (n: string, a: Row) => {
    if (n === 'record_notification') { logged.push(a); return { data: null, error: null }; }
    return { data: RECIPIENTS, error: null };
  },
};

beforeAll(async () => {
  (globalThis as any).__client = client;
  (globalThis as any).Deno = {
    env: { get: (k: string) => ({ SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'test', ONESIGNAL_APP_ID: 'app', ONESIGNAL_REST_API_KEY: 'k' } as any)[k] },
    serve: (h: typeof handler) => { handler = h; },
  };
  const out = await build({
    entryPoints: [resolve('supabase/functions/notify-fanout/index.ts')], bundle: true, write: false, format: 'esm',
    plugins: [{ name: 'jsr', setup(b) {
      b.onResolve({ filter: /^jsr:/ }, (a) => ({ path: a.path, namespace: 'jsr' }));
      b.onLoad({ filter: /.*/, namespace: 'jsr' }, () => ({ contents: 'export const createClient = () => globalThis.__client;' }));
    } }],
  });
  const f = join(mkdtempSync(join(tmpdir(), 'fanout-')), 'fn.mjs');
  writeFileSync(f, out.outputFiles[0].text);
  await import(/* @vite-ignore */ pathToFileURL(f).href);
});
afterEach(() => { vi.unstubAllGlobals(); logged = []; });

const call = (severity = 'critical') => handler(new Request('http://x', {
  method: 'POST', headers: { Authorization: 'Bearer test' },
  body: JSON.stringify({ elder_id: 'e', severity, source_kind: 'sos', title_ar: 'SOS from Hassan', body_ar: 'Call now.',
    location: { url: 'https://maps.google.com/?q=1,2', text_en: 'Last known location: L', text_ar: 'L' } }),
}));
function oneSignal(answer: (body: any, n: number) => Promise<Response> | Response) {
  const bodies: any[] = [];
  vi.stubGlobal('fetch', async (_u: string, o: any) => { const b = JSON.parse(o.body); bodies.push(b); return answer(b, bodies.length); });
  return bodies;
}
const ok = () => new Response(JSON.stringify({ id: 'n1' }));

describe('notify-fanout, an SOS', () => {
  it('goes to everyone at the same moment, not one after the other', async () => {
    let waiting = 0; let release!: () => void;
    const all = new Promise<void>((r) => { release = r; });
    // Nobody is answered until all three have been sent: one-by-one sending would hang here.
    const bodies = oneSignal(async () => { if (++waiting === 3) release(); await all; return ok(); });
    expect((await call()).status).toBe(200);
    expect(bodies.map((b) => b.include_player_ids[0]).sort()).toEqual(['p-daughter', 'p-doctor', 'p-son']);
    expect(bodies.every((b) => b.priority === 10 && b.existing_android_channel_id === 'salem_emergency')).toBe(true);
    expect(logged).toHaveLength(3);
    expect(logged.every((l) => l.p_delivered === true)).toBe(true);
  });
  it('the doctor never gets the location, and the log never holds it', async () => {
    const bodies = oneSignal(ok);
    await call();
    const of = (id: string) => bodies.find((b) => b.include_player_ids[0] === `p-${id}`);
    expect(of('son').contents.en).toContain('Last known location');
    expect(of('doctor').contents.en).toBe('Call now.');
    expect(of('doctor').data).not.toHaveProperty('location_url');
    expect(logged.every((l) => l.p_body_ar === 'Call now.')).toBe(true);
  });
  it('a refused emergency push is tried again without the channel', async () => {
    const bodies = oneSignal((b) => b.existing_android_channel_id ? new Response('{"errors":["bad channel"]}', { status: 400 }) : ok());
    await call();
    expect(bodies).toHaveLength(6);
    expect(logged.filter((l) => l.p_delivered)).toHaveLength(3);
  });
  it('a network error for one person never stops the others', async () => {
    oneSignal((b) => { if (b.include_player_ids[0] === 'p-daughter') throw new Error('network'); return ok(); });
    expect((await call()).status).toBe(200);
    expect(logged.filter((l) => l.p_delivered).map((l) => l.p_recipient).sort()).toEqual(['doctor', 'son']);
    expect(logged.find((l) => l.p_recipient === 'daughter')).toMatchObject({ p_delivered: false, p_error: 'network' });
  });
  it('an ordinary push is not tried twice', async () => {
    const bodies = oneSignal(() => new Response('{}', { status: 500 }));
    await call('warning');
    expect(bodies).toHaveLength(3);
    expect(logged.every((l) => l.p_delivered === false)).toBe(true);
  });
});
