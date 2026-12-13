// step33a: the Salem Band over Bluetooth in the app — band heart rate (once a minute, kept
// out of Rafiq / Trend Watch), band SOS and falls through the normal emergency push, late
// events never dropped, and every non-band push exactly as step28a sent it.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { extractFunction, migration } from './harness';

const STEP33A = '20261203090000_step33a_band_ble.sql';
const STEP33B = '20261203090100_step33b_band_steps.sql';
const STEP33C = '20261203090200_step33c_band_skin_temperature.sql';
const STEP28A = '20261013140000_step28a_emergency_first.sql';
const FANOUT = '20261022090000_step30a_retire_llm_rafiq.sql';
const STEP27C = '20261013130200_step27c_band_functions.sql';

const ELDER = '00000000-0000-4000-a000-0000000000e1';
const CARER = '00000000-0000-4000-a000-0000000000c1';
const ELDER2 = '00000000-0000-4000-a000-0000000000e2';

// Live shapes (read from salem-prod 2026-12-03): vitals columns + the step27b band index,
// health_alerts, the alert enums. _post_edge records each push; _emergency_location needs
// PostGIS, so it returns null here.
const SCHEMA = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;

create type public.alert_kind as enum ('sos','fall_detected','hr_high','hr_low','spo2_low','zone_exit','low_battery',
  'no_movement','med_missed','trend','band_off_wrist','band_no_data','rafiq');
create type public.alert_severity as enum ('info','warning','critical');
create type public.vital_kind as enum ('heart_rate','blood_pressure','spo2','steps','weight','temperature','sleep',
  'glucose','skin_temperature','active_minutes','movement');
create type public.vital_source as enum ('manual','healthkit','health_connect','watch','ai_inferred','band');

create table public.profiles (id uuid primary key, display_name text, role text, timezone text default 'Africa/Cairo');
create table public.vitals (
  id bigserial primary key, elder_id uuid not null references public.profiles(id) on delete cascade,
  kind public.vital_kind not null, value_numeric numeric, value_systolic smallint, value_diastolic smallint,
  unit text, source public.vital_source not null default 'manual', device_id text,
  captured_at timestamptz not null, created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), is_resting boolean, quality smallint,
  constraint vitals_quality_range check (quality is null or (quality >= 0 and quality <= 100)));
create unique index vitals_band_dedupe on public.vitals (device_id, kind, captured_at) where source = 'band';
create table public.health_alerts (
  id uuid primary key default gen_random_uuid(),
  elder_id uuid not null references public.profiles(id) on delete cascade,
  kind public.alert_kind not null, severity public.alert_severity not null,
  payload jsonb not null default '{}', acknowledged_by uuid, acknowledged_at timestamptz,
  resolved_at timestamptz, created_at timestamptz not null default now());

create table public.test_edge_calls (id serial primary key, fn text, body jsonb);
create function public._post_edge(p_fn text, p_body jsonb) returns void language sql as
  $$ insert into public.test_edge_calls (fn, body) values (p_fn, p_body) $$;
create function public._emergency_location(p_alert uuid, p_elder uuid) returns jsonb language sql as $$ select null::jsonb $$;
create function public._notify_alert_plain(p_alert public.health_alerts) returns void language sql as $$ select $$;

-- Trend Watch (step26b shapes): its config and its daily summaries.
create table public.trend_config (key text primary key, value numeric not null, description text not null default '');
insert into public.trend_config (key, value) values ('band_quality_min', 60), ('min_readings_band', 1), ('min_readings_manual', 1);
create table public.vital_daily_summaries (elder_id uuid, metric text, day date, value numeric, median numeric, mean numeric,
  min numeric, max numeric, total numeric, n integer, from_band boolean, enough boolean);

-- The October server band path (step27b/c shapes): a band fall lives in band_events, which
-- needs a registered band. _band_fall_alert would raise the "nobody answered" alert.
create table public.band_devices (id uuid primary key default gen_random_uuid(), elder_id uuid);
create table public.band_events (id uuid primary key default gen_random_uuid(),
  elder_id uuid not null references public.profiles(id), band_id uuid not null references public.band_devices(id),
  kind text not null, status text not null default 'logged', respond_by timestamptz);
create function public._band_fall_alert(p_event uuid, p_why text, p_by uuid) returns void language sql as $$
  insert into public.health_alerts (elder_id, kind, severity, payload)
  select e.elder_id, 'fall_detected', 'critical', jsonb_build_object('source', 'band_ingest') from public.band_events e where e.id = p_event;
  update public.band_events set status = 'alerted' where id = p_event $$;
`;

let db: PGlite;
const as = async (who: string | null) => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who ?? ''}', false);`);
  if (who) await db.exec('set role authenticated');
};
const q = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const pushes = async () => {
  await db.exec('reset role');
  return q<{ body: { texts: { en: { title: string; body: string }; ar: { body: string } }; source_id: string } }>(
    'select body from public.test_edge_calls order by id');
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  // The live trigger and step28a's push, verbatim.
  await db.exec(extractFunction(FANOUT, 'tg_health_alert_fanout'));
  await db.exec(`create trigger trg_health_alert_fanout after insert on public.health_alerts
                   for each row execute function public.tg_health_alert_fanout();`);
  await db.exec(extractFunction(STEP28A, '_notify_emergency_first'));
  // step28a's version kept under another name, to compare non-band pushes byte for byte.
  await db.exec(extractFunction(STEP28A, '_notify_emergency_first').replace(
    'function public._notify_emergency_first(', 'function public._notify_emergency_first_step28a('));
  await db.exec(migration(STEP33A));
  await db.exec(migration(STEP33A)); // safe to apply twice
  await db.exec(migration(STEP33B));
  await db.exec(migration(STEP33B)); // safe to apply twice
  await db.exec(migration(STEP33C));
  await db.exec(migration(STEP33C)); // safe to apply twice
  await db.exec(extractFunction(STEP27C, 'band_escalate_falls'));
  await db.exec(`insert into public.profiles (id, display_name, role) values
    ('${ELDER}', 'Ahmed Ali', 'elder'), ('${CARER}', 'Mona', 'family'), ('${ELDER2}', 'Samia', 'elder');`);
}, 60_000);

beforeEach(async () => {
  await as(null);
  await db.exec('truncate public.vitals, public.health_alerts, public.test_edge_calls, public.vital_daily_summaries, public.band_events, public.band_devices;');
  await db.exec("update public.trend_config set value = 60 where key = 'band_quality_min';");
});

describe('band_hr_save', () => {
  it('saves one reading a minute as source band, quality 59, not resting', async () => {
    await as(ELDER);
    const first = await q<{ ok: boolean }>('select public.band_hr_save(72) ok');
    const again = await q<{ ok: boolean }>('select public.band_hr_save(75) ok');
    expect(first[0].ok).toBe(true);
    expect(again[0].ok).toBe(false); // same minute: one reading only
    await as(null);
    const rows = await q<{ source: string; quality: number; is_resting: boolean; value_numeric: string; device_id: string; sec: number }>(
      `select source::text, quality, is_resting, value_numeric::text, device_id, extract(second from captured_at)::int sec from public.vitals`);
    expect(rows).toEqual([{ source: 'band', quality: 59, is_resting: false, value_numeric: '72', device_id: `ble:${ELDER}`, sec: 0 }]);
  });

  it('quality stays below both thresholds (Trend Watch band_quality_min and Rafiq min_quality are 60)', async () => {
    await as(ELDER);
    await q('select public.band_hr_save(80)');
    await as(null);
    const [{ quality }] = await q<{ quality: number }>('select quality from public.vitals');
    expect(quality).toBeLessThan(60);
  });

  it('drops impossible values and old or future times', async () => {
    await as(ELDER);
    for (const [bpm, at] of [[39, 'now()'], [181, 'now()'], [null, 'now()'], [72, "now() - interval '11 minutes'"], [72, "now() + interval '3 minutes'"]] as const) {
      const [{ ok }] = await q<{ ok: boolean }>(`select public.band_hr_save(${bpm ?? 'null'}, ${at}) ok`);
      expect(ok, `${bpm} at ${at}`).toBe(false);
    }
    await as(null);
    expect(await q('select 1 from public.vitals')).toHaveLength(0);
  });

  it('a reading from 5 minutes ago is kept in its own minute', async () => {
    await as(ELDER);
    expect((await q<{ ok: boolean }>("select public.band_hr_save(70, now() - interval '5 minutes') ok"))[0].ok).toBe(true);
    expect((await q<{ ok: boolean }>('select public.band_hr_save(71) ok'))[0].ok).toBe(true);
  });

  it('only the elder: a caregiver or a signed-out caller is refused', async () => {
    await as(CARER);
    await expect(q('select public.band_hr_save(72)')).rejects.toThrow(/only the elder/);
    await as(null);
    await db.exec('set role anon');
    await expect(q('select public.band_hr_save(72)')).rejects.toThrow(/permission denied/);
  });
});

describe('raise_band_alert', () => {
  it('band SOS: a critical sos alert and the normal emergency push, worded for the band', async () => {
    await as(ELDER);
    const [a] = await q<{ id: string; kind: string; severity: string; payload: Record<string, unknown> }>(
      "select id, kind::text, severity::text, payload from public.raise_band_alert('sos', 0, 7)");
    expect(a.kind).toBe('sos');
    expect(a.severity).toBe('critical');
    expect(a.payload).toMatchObject({ source: 'salem_band', raised_by: ELDER, band_event_id: 7 });
    expect(a.payload).not.toHaveProperty('late_s');
    const p = await pushes();
    expect(p).toHaveLength(1);
    expect(p[0].body.source_id).toBe(a.id);
    expect(p[0].body.texts.en).toEqual({ title: 'SOS from Ahmed', body: 'Ahmed pressed the SOS button on the Salem Band. Call them now.' });
  });

  it('a late SOS is never dropped and says how late it is', async () => {
    await as(ELDER);
    const [a] = await q<{ payload: { late_s: number; pressed_at: string } }>("select payload from public.raise_band_alert('sos', 720, 3)");
    expect(a.payload.late_s).toBe(720);
    const lateBy = (Date.now() - Date.parse(a.payload.pressed_at)) / 1000;
    expect(lateBy).toBeGreaterThan(715);
    expect(lateBy).toBeLessThan(730);
    const [p] = await pushes();
    expect(p.body.texts.en.body).toBe('Delayed: pressed 12 min ago. Ahmed pressed the SOS button on the Salem Band. Call them now.');
    expect(p.body.texts.ar.body).toMatch(/^متأخر: ضُغط منذ 12 دقيقة\. /);
  });

  it('hours after 2 h; under a minute is not "late"; ago is clamped to 0..7 days', async () => {
    await as(ELDER);
    await q("select public.raise_band_alert('sos', 3 * 3600 + 5, 1)");
    await q("select public.raise_band_alert('sos', 59, 2)");
    const [late] = await q<{ payload: { late_s: number } }>("select payload from public.raise_band_alert('sos', 99999999, 4)");
    await q("select public.raise_band_alert('sos', -50, 5)");
    const bodies = (await pushes()).map((p) => p.body.texts.en.body);
    expect(bodies[0]).toMatch(/^Delayed: pressed 3 h ago\. /);
    expect(bodies[1]).not.toMatch(/Delayed/);
    expect(late.payload.late_s).toBe(7 * 24 * 3600);
    expect(bodies[3]).not.toMatch(/Delayed/);
  });

  it('the band resending the same event does not alarm the family twice', async () => {
    await as(ELDER);
    const [a] = await q<{ id: string }>("select id from public.raise_band_alert('sos', 30, 9)");
    const [b] = await q<{ id: string }>("select id from public.raise_band_alert('sos', 60, 9)"); // same press, received later
    expect(b.id).toBe(a.id);
    expect(await pushes()).toHaveLength(1);
  });

  it('a new press that reuses an id (the band restarted) is a new alert', async () => {
    await as(ELDER);
    const [a] = await q<{ id: string }>("select id from public.raise_band_alert('sos', 600, 1)");
    const [b] = await q<{ id: string }>("select id from public.raise_band_alert('sos', 0, 1)");
    expect(b.id).not.toBe(a.id);
    expect(await pushes()).toHaveLength(2);
  });

  it('a fall nobody cancelled: kind fall_detected, worded for the band, late fall says when it happened', async () => {
    await as(ELDER);
    const [a] = await q<{ kind: string }>("select kind::text from public.raise_band_alert('fall', 30, 11)");
    expect(a.kind).toBe('fall_detected');
    await q("select public.raise_band_alert('fall', 300, 12)");
    const p = await pushes();
    expect(p[0].body.texts.en).toEqual({
      title: 'Possible fall: Ahmed',
      body: "The Salem Band detected a possible fall and Ahmed didn't answer. Call them now.",
    });
    expect(p[1].body.texts.en.body).toMatch(/^Delayed: happened 5 min ago\. The Salem Band detected a possible fall/);
  });

  it('never puts coordinates in the alert (doctors can read alerts)', async () => {
    await as(ELDER);
    const [a] = await q<{ payload: Record<string, unknown> }>("select payload from public.raise_band_alert('sos', 0, 2)");
    expect(Object.keys(a.payload).sort()).toEqual(['band_event_id', 'pressed_at', 'raised_by', 'source']);
  });

  it('only the elder; only sos or fall', async () => {
    await as(CARER);
    await expect(q("select public.raise_band_alert('sos', 0, 1)")).rejects.toThrow(/only the elder/);
    await as(ELDER);
    await expect(q("select public.raise_band_alert('hr_high', 0, 1)")).rejects.toThrow(/kind must be sos or fall/);
    await as(null);
    await db.exec('set role anon');
    await expect(q("select public.raise_band_alert('sos', 0, 1)")).rejects.toThrow(/permission denied/);
  });
});

describe('_notify_emergency_first: everything that is not from the band is unchanged', () => {
  for (const [label, kind, payload] of [
    ['in-app SOS button', 'sos', { source: 'manual_button', raised_by: ELDER }],
    ['SOS raised by a caregiver', 'sos', { source: 'manual_button', raised_by: CARER }],
    ['fall from elsewhere', 'fall_detected', { source: 'band_ingest' }],
  ] as const) {
    it(label, async () => {
      await db.exec(`reset role; alter table public.health_alerts disable trigger trg_health_alert_fanout;`);
      const [row] = await q<{ id: string }>(
        `insert into public.health_alerts (elder_id, kind, severity, payload) values ($1, $2, 'critical', $3) returning id`,
        [ELDER, kind, JSON.stringify(payload)]);
      await db.exec(`alter table public.health_alerts enable trigger trg_health_alert_fanout;`);
      await q(`select public._notify_emergency_first_step28a(a) from public.health_alerts a where a.id = $1`, [row.id]);
      await q(`select public._notify_emergency_first(a) from public.health_alerts a where a.id = $1`, [row.id]);
      const [before, after] = (await pushes()).map((p) => p.body);
      expect(after).toEqual(before);
    });
  }
});

describe('band readings never reach Trend Watch, whatever the threshold', () => {
  const refresh = () => q(`select public.refresh_vital_daily_summaries('${ELDER}', current_date - 1, current_date)`);
  const metrics = async () => (await q<{ metric: string; n: number }>(
    'select metric, n from public.vital_daily_summaries order by metric')).map((r) => `${r.metric}:${r.n}`);

  it('a Bluetooth band reading is skipped even with band_quality_min 0 and quality 100', async () => {
    await as(null);
    await db.exec("update public.trend_config set value = 0 where key = 'band_quality_min';");
    await db.exec(`insert into public.vitals (elder_id, kind, value_numeric, source, device_id, captured_at, quality, is_resting)
                   values ('${ELDER}', 'heart_rate', 70, 'band', 'ble:${ELDER}', now() - interval '1 hour', 100, true);`);
    await refresh();
    expect(await metrics()).toEqual([]);
  });

  it('…while other readings still count (a registered band, a typed-in reading)', async () => {
    await as(null);
    await db.exec(`insert into public.vitals (elder_id, kind, value_numeric, source, device_id, captured_at, quality, is_resting) values
      ('${ELDER}', 'heart_rate', 70, 'band', 'ble:${ELDER}', now() - interval '1 hour', 100, true),
      ('${ELDER}', 'heart_rate', 66, 'band', 'SB-0001', now() - interval '2 hours', 90, true),
      ('${ELDER}', 'heart_rate', 72, 'manual', null, now() - interval '3 hours', null, null);`);
    await refresh();
    expect(await metrics()).toEqual(['resting_hr:2']);
  });

  it('what band_hr_save stores is skipped too', async () => {
    await as(ELDER);
    await q('select public.band_hr_save(72)');
    await as(null);
    await db.exec("update public.trend_config set value = 0 where key = 'band_quality_min';");
    await refresh();
    expect(await metrics()).toEqual([]);
  });
});

describe('one band fall, one alert', () => {
  it('raise_band_alert never writes band_events, so the October 30-second job finds nothing', async () => {
    await as(ELDER);
    await q("select public.raise_band_alert('fall', 35, 21)");
    await q("select public.raise_band_alert('fall', 37, 21)"); // the band resends before the ACK
    await as(null);
    expect(await q('select 1 from public.band_events')).toHaveLength(0);
    const [{ n }] = await q<{ n: number }>('select public.band_escalate_falls() n');
    expect(n).toBe(0);
    expect(await q("select 1 from public.health_alerts where kind = 'fall_detected'")).toHaveLength(1);
    expect(await pushes()).toHaveLength(1);
  });

  it('the October path still works for its own (registered-band) falls — the two never meet', async () => {
    await as(null);
    const [{ id: band }] = await q<{ id: string }>(`insert into public.band_devices (elder_id) values ('${ELDER}') returning id`);
    await q(`insert into public.band_events (elder_id, band_id, kind, status, respond_by)
             values ('${ELDER}', '${band}', 'fall', 'pending', now() - interval '1 second')`);
    const [{ n }] = await q<{ n: number }>('select public.band_escalate_falls() n');
    expect(n).toBe(1);
    const alerts = await q<{ src: string }>("select payload->>'source' src from public.health_alerts");
    expect(alerts.map((a) => a.src)).toEqual(['band_ingest']);
  });
});

describe('security: both functions act only for the signed-in elder', () => {
  it('SECURITY DEFINER with a fixed search_path, and no elder_id parameter at all', async () => {
    await as(null);
    const rows = await q<{ name: string; secdef: boolean; config: string[]; args: string }>(`
      select p.proname name, p.prosecdef secdef, p.proconfig config, pg_get_function_identity_arguments(p.oid) args
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('band_hr_save', 'raise_band_alert')
       order by 1`);
    expect(rows).toEqual([
      { name: 'band_hr_save', secdef: true, config: ['search_path=public'], args: 'p_bpm numeric, p_at timestamp with time zone' },
      { name: 'raise_band_alert', secdef: true, config: ['search_path=public'], args: 'p_kind text, p_ago_s integer, p_event_id integer' },
    ]);
  });

  it('every row written belongs to the caller; another elder sees nothing new', async () => {
    await as(ELDER2);
    await q('select public.band_hr_save(80)');
    await q("select public.raise_band_alert('sos', 0, 1)");
    await as(null);
    expect((await q<{ e: string }>('select distinct elder_id::text e from public.vitals')).map((r) => r.e)).toEqual([ELDER2]);
    expect((await q<{ e: string }>('select distinct elder_id::text e from public.health_alerts')).map((r) => r.e)).toEqual([ELDER2]);
  });

  it("a resent event id from another elder is never mistaken for this elder's", async () => {
    await as(ELDER2);
    const [a] = await q<{ id: string }>("select id from public.raise_band_alert('sos', 0, 5)");
    await as(ELDER);
    const [b] = await q<{ id: string; elder_id: string }>("select id, elder_id::text from public.raise_band_alert('sos', 0, 5)");
    expect(b.id).not.toBe(a.id);
    expect(b.elder_id).toBe(ELDER);
  });
});

describe('band_steps_save (step33b)', () => {
  it('one row a minute; a second call the same minute adds to it', async () => {
    await as(ELDER);
    expect((await q<{ ok: boolean }>('select public.band_steps_save(40) ok'))[0].ok).toBe(true);
    expect((await q<{ ok: boolean }>('select public.band_steps_save(25) ok'))[0].ok).toBe(true);
    expect((await q<{ ok: boolean }>("select public.band_steps_save(10, now() - interval '3 minutes') ok"))[0].ok).toBe(true);
    await as(null);
    const rows = await q<{ v: string; source: string; device_id: string }>(
      "select value_numeric::text v, source::text, device_id from public.vitals where kind = 'steps' order by captured_at");
    expect(rows).toEqual([
      { v: '10', source: 'band', device_id: `ble:${ELDER}` },
      { v: '65', source: 'band', device_id: `ble:${ELDER}` },
    ]);
  });

  it('drops nonsense and old or future times; only the elder', async () => {
    await as(ELDER);
    for (const [n, at] of [[0, 'now()'], [-5, 'now()'], [2001, 'now()'], [null, 'now()'], [10, "now() - interval '11 minutes'"]] as const) {
      expect((await q<{ ok: boolean }>(`select public.band_steps_save(${n ?? 'null'}, ${at}) ok`))[0].ok, `${n} ${at}`).toBe(false);
    }
    await as(CARER);
    await expect(q('select public.band_steps_save(10)')).rejects.toThrow(/only the elder/);
  });

  it('never reaches Trend Watch', async () => {
    await as(ELDER);
    await q('select public.band_steps_save(120)');
    await as(null);
    await db.exec("update public.trend_config set value = 0 where key = 'band_quality_min';");
    await q(`select public.refresh_vital_daily_summaries('${ELDER}', current_date - 1, current_date)`);
    expect(await q('select 1 from public.vital_daily_summaries')).toHaveLength(0);
  });

  it('SECURITY DEFINER, fixed search_path, no elder_id parameter; the app may call it, anon may not', async () => {
    await as(null);
    const [r] = await q<{ secdef: boolean; config: string[]; args: string }>(`
      select prosecdef secdef, proconfig config, pg_get_function_identity_arguments(oid) args
        from pg_proc where pronamespace = 'public'::regnamespace and proname = 'band_steps_save'`);
    expect(r).toEqual({ secdef: true, config: ['search_path=public'], args: 'p_steps integer, p_at timestamp with time zone' });
    const can = async (role: string) =>
      (await q<{ ok: boolean }>(`select has_function_privilege('${role}', 'public.band_steps_save(integer, timestamptz)', 'execute') ok`))[0].ok;
    expect(await can('authenticated')).toBe(true);
    expect(await can('anon')).toBe(false);
  });
});

describe('band_skin_save (step33c)', () => {
  it('one reading a minute, rounded to 0.1 °C, source band', async () => {
    await as(ELDER);
    expect((await q<{ ok: boolean }>('select public.band_skin_save(33.44) ok'))[0].ok).toBe(true);
    expect((await q<{ ok: boolean }>('select public.band_skin_save(34) ok'))[0].ok).toBe(false); // same minute
    await as(null);
    expect(await q("select value_numeric::text v, unit, source::text, device_id from public.vitals where kind = 'skin_temperature'"))
      .toEqual([{ v: '33.4', unit: '°C', source: 'band', device_id: `ble:${ELDER}` }]);
  });
  it('drops off-skin / impossible values; only the elder; never Trend Watch', async () => {
    await as(ELDER);
    for (const c of [24.9, 42.1, null]) expect((await q<{ ok: boolean }>(`select public.band_skin_save(${c ?? 'null'}) ok`))[0].ok).toBe(false);
    await as(CARER);
    await expect(q('select public.band_skin_save(33)')).rejects.toThrow(/only the elder/);
    await as(ELDER);
    await q('select public.band_skin_save(33)');
    await as(null);
    await q(`select public.refresh_vital_daily_summaries('${ELDER}', current_date - 1, current_date)`);
    expect(await q('select 1 from public.vital_daily_summaries')).toHaveLength(0);
  });
  it('SECURITY DEFINER, fixed search_path, no elder_id; app yes, anon no', async () => {
    await as(null);
    const [r] = await q<{ secdef: boolean; config: string[]; args: string; auth: boolean; anon: boolean }>(`
      select prosecdef secdef, proconfig config, pg_get_function_identity_arguments(oid) args,
             has_function_privilege('authenticated', oid, 'execute') auth, has_function_privilege('anon', oid, 'execute') anon
        from pg_proc where pronamespace = 'public'::regnamespace and proname = 'band_skin_save'`);
    expect(r).toEqual({ secdef: true, config: ['search_path=public'], args: 'p_celsius numeric, p_at timestamp with time zone', auth: true, anon: false });
  });
});

describe('grants', () => {
  it('the app may call band_hr_save and raise_band_alert; nobody outside calls the push', async () => {
    await as(null);
    const can = async (role: string, sig: string) =>
      (await q<{ ok: boolean }>(`select has_function_privilege('${role}', '${sig}', 'execute') ok`))[0].ok;
    expect(await can('authenticated', 'public.band_hr_save(numeric, timestamptz)')).toBe(true);
    expect(await can('authenticated', 'public.raise_band_alert(text, integer, integer)')).toBe(true);
    expect(await can('anon', 'public.band_hr_save(numeric, timestamptz)')).toBe(false);
    expect(await can('anon', 'public.raise_band_alert(text, integer, integer)')).toBe(false);
    expect(await can('authenticated', 'public._notify_emergency_first(public.health_alerts)')).toBe(false);
    expect(await can('authenticated', 'public.refresh_vital_daily_summaries(uuid, date, date)')).toBe(false);
    expect(await can('service_role', 'public.refresh_vital_daily_summaries(uuid, date, date)')).toBe(true);
  });
});

describe('step33d: vitals in the realtime publication', () => {
  it('adds vitals once, safely twice, and touches nothing else', async () => {
    const db2 = new PGlite();
    await db2.exec(`create table public.vitals (id bigserial primary key); create table public.messages (id bigserial primary key);
                    create publication supabase_realtime for table public.messages;`);
    await db2.exec(migration('20261203090300_step33d_vitals_realtime.sql'));
    await db2.exec(migration('20261203090300_step33d_vitals_realtime.sql'));
    const r = await db2.query<{ t: string }>(`select tablename t from pg_publication_tables where pubname = 'supabase_realtime' order by 1`);
    expect(r.rows.map((x) => x.t)).toEqual(['messages', 'vitals']);
  }, 60_000);
});
