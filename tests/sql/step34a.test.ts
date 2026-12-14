// step34a: Rafiq chat with a language model — consent, the elder-only chat, what
// caregivers may see (only what the elder shared, never doctors), the daily quota,
// the image bucket and the urgent alert from the chat.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { extractFunction, migration } from './harness';

const CRON = `create schema if not exists cron;
create table if not exists cron.job (jobid serial primary key, jobname text, schedule text, command text, active boolean not null default true);
create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (job_name, schedule, command) returning jobid $$;
create or replace function cron.unschedule(job_id bigint) returns boolean language sql as
  $$ with d as (delete from cron.job where jobid = job_id returning 1) select exists (select 1 from d) $$;`;

const STEP34A = '20261204090000_step34a_rafiq_chat.sql';
const STEP32A = '20261101090000_step32a_rafiq_chat.sql';
const STEP34B = '20261204150000_step34b_rafiq_llm_fixes.sql';
const STEP34C = '20261205090000_step34c_rafiq_proactive.sql';

const ELDER = '00000000-0000-4000-a000-0000000000e1';
const CARER = '00000000-0000-4000-a000-0000000000c1';
const DOCTOR = '00000000-0000-4000-a000-0000000000d1';
const ELDER2 = '00000000-0000-4000-a000-0000000000e2';
const CIRCLE = '00000000-0000-4000-a000-00000000cc01';

// Live shapes (salem-prod 2026-12-04). Supabase grants table rights to anon/authenticated
// by default, so the migration's revokes are what keep rows away.
const SCHEMA = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
create table auth.users (id uuid primary key, email text);
grant usage on schema public to anon, authenticated, service_role;

create type public.alert_kind as enum ('sos','fall_detected','hr_high','hr_low','spo2_low','zone_exit','low_battery',
  'no_movement','med_missed','trend','band_off_wrist','band_no_data','rafiq');
create type public.alert_severity as enum ('info','warning','critical');

create table public.profiles (id uuid primary key, display_name text, role text,
  mood_notify_family boolean not null default true);
create table public.app_config (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table public.care_circles (id uuid primary key, elder_id uuid);
create table public.care_circle_members (id uuid primary key default gen_random_uuid(), circle_id uuid, user_id uuid,
  member_role text, can_read_health boolean, status text);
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

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant select, insert, delete on storage.objects to authenticated;
`;

let db: PGlite;
const as = async (who: string | null) => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who ?? ''}', false);`);
  if (who) await db.exec('set role authenticated');
};
const q = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const fails = async (sql: string) => {
  try { await db.query(sql); } catch (e) { return String((e as Error).message); }
  return null;
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(extractFunction(STEP32A, '_can_read_mood'));
  await db.exec(migration(STEP34A));
  await db.exec(migration(STEP34A)); // safe to apply twice
  await db.exec(`insert into public.profiles (id, display_name, role) values
    ('${ELDER}', 'Ahmed Ali', 'elder'), ('${CARER}', 'Mona', 'family'), ('${DOCTOR}', 'Dr Sara', 'doctor'),
    ('${ELDER2}', 'Samia', 'elder');
    insert into auth.users values ('${ELDER}', 'e1@salem.test'), ('${ELDER2}', 'samia@gmail.com'), ('${CARER}', 'mona@salem.test'),
      ('00000000-0000-4000-a000-0000000000ff', 'someone@gmail.com');
    insert into public.profiles (id, display_name, role) values ('00000000-0000-4000-a000-0000000000ff', 'Ahmed', 'elder');
    insert into public.care_circles values ('${CIRCLE}', '${ELDER}');
    insert into public.care_circle_members (circle_id, user_id, member_role, can_read_health, status) values
      ('${CIRCLE}', '${CARER}', 'primary_caretaker', true, 'active'),
      ('${CIRCLE}', '${DOCTOR}', 'doctor', true, 'active');`);
}, 60_000);

beforeEach(async () => {
  await as(null);
  await db.exec(`truncate public.rafiq_messages, public.rafiq_plans, public.rafiq_concerns, public.rafiq_medical_files,
    public.rafiq_usage, public.health_alerts, public.test_edge_calls, storage.objects cascade;
    update public.profiles set rafiq_chat_enabled = false, rafiq_mood_sharing_enabled = false, rafiq_image_sharing_enabled = false;`);
});

describe('config + consent', () => {
  it('adds the rafiq_llm config once, with the kill switch on and no key in it', async () => {
    const rows = await q<{ value: Record<string, any> }>("select value from public.app_config where key = 'rafiq_llm'");
    expect(rows).toHaveLength(1);
    expect(rows[0].value.llm_enabled).toBe(true);
    expect(rows[0].value.providers.map((p: { name: string }) => p.name)).toEqual(['deepseek', 'glm']);
    expect(rows[0].value.providers[0].model).toBe('accounts/fireworks/models/deepseek-v4p1-flash-1017');
    expect(rows[0].value.access.mode).toBe('test_only');
    expect(rows[0].value.daily_messages).toBe(150);
    expect(rows[0].value.daily_images).toBe(15);
    expect(JSON.stringify(rows[0].value).toLowerCase()).not.toMatch(/api_?key|secret|bearer|fw_/);
  });

  it('everything is off until the elder agrees; sharing needs chat on', async () => {
    const before = await q<Record<string, boolean>>(`select rafiq_chat_enabled c, rafiq_mood_sharing_enabled m, rafiq_image_sharing_enabled i from public.profiles where id = '${ELDER}'`);
    expect(before[0]).toEqual({ c: false, m: false, i: false });
    await as(ELDER);
    await q('select public.set_rafiq_consent(false, true, true)');
    await as(null);
    const off = await q<Record<string, boolean>>(`select rafiq_chat_enabled c, rafiq_mood_sharing_enabled m, rafiq_image_sharing_enabled i from public.profiles where id = '${ELDER}'`);
    expect(off[0]).toEqual({ c: false, m: false, i: false });
    await as(ELDER);
    await q('select public.set_rafiq_consent(true, true, false)');
    await as(null);
    const on = await q<Record<string, boolean>>(`select rafiq_chat_enabled c, rafiq_mood_sharing_enabled m, rafiq_image_sharing_enabled i from public.profiles where id = '${ELDER}'`);
    expect(on[0]).toEqual({ c: true, m: true, i: false });
  });

  it('test accounts only until the privacy policy is updated: @salem.test + the listed user', async () => {
    const avail = async (who: string) => { await as(who); return (await q<{ a: boolean }>('select public.rafiq_llm_available() a'))[0].a; };
    expect(await avail(ELDER)).toBe(true);                                   // @salem.test elder
    expect(await avail('00000000-0000-4000-a000-0000000000ff')).toBe(true);  // Ahmed (listed)
    expect(await avail(ELDER2)).toBe(false);                                 // a real gmail elder
    expect(await avail(CARER)).toBe(false);                                  // not an elder
    await as(ELDER2);
    expect(await fails('select public.set_rafiq_consent(true, false, false)')).toMatch(/not_available/);
    await q('select public.set_rafiq_consent(false, false, false)');         // turning it off always works
    await as(null);
    await db.exec(`update public.app_config set value = jsonb_set(value, '{access,mode}', '"all"') where key = 'rafiq_llm'`);
    expect(await avail(ELDER2)).toBe(true);
    await as(null);
    await db.exec(`update public.app_config set value = jsonb_set(value, '{access,mode}', '"test_only"') where key = 'rafiq_llm'`);
  });

  it('only an elder can set consent', async () => {
    await as(CARER);
    expect(await fails('select public.set_rafiq_consent(true, true, true)')).toMatch(/elders only/);
  });
});

describe('the chat is the elder\'s only', () => {
  beforeEach(async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_messages (elder_id, role, text) values
      ('${ELDER}', 'elder', 'هعمل ملوخية النهارده'), ('${ELDER}', 'rafiq', 'بالهنا يا حاج'), ('${ELDER2}', 'elder', 'hi');
      update public.profiles set rafiq_chat_enabled = true, rafiq_mood_sharing_enabled = true, rafiq_image_sharing_enabled = true;`);
  });

  it('the elder reads their own messages and nobody else\'s', async () => {
    await as(ELDER);
    const rows = await q<{ text: string }>('select text from public.rafiq_messages order by created_at');
    expect(rows.map((r) => r.text)).toEqual(['هعمل ملوخية النهارده', 'بالهنا يا حاج']);
  });

  it('caregivers and doctors read no message, even with every sharing switch on', async () => {
    for (const who of [CARER, DOCTOR]) {
      await as(who);
      expect(await q('select * from public.rafiq_messages')).toEqual([]);
    }
  });

  it('nobody writes messages directly (only the edge function, as service role)', async () => {
    await as(ELDER);
    expect(await fails(`insert into public.rafiq_messages (elder_id, role, text) values ('${ELDER}', 'rafiq', 'fake')`)).toMatch(/permission denied/);
    expect(await fails(`update public.rafiq_messages set text = 'x'`)).toMatch(/permission denied/);
  });

  it('the elder can delete their own chat', async () => {
    await as(ELDER);
    await q('delete from public.rafiq_messages');
    await as(null);
    const left = await q<{ elder_id: string }>('select elder_id from public.rafiq_messages');
    expect(left).toEqual([{ elder_id: ELDER2 }]);
  });

  it('anon reads nothing', async () => {
    await db.exec("reset role; set role anon;");
    expect(await fails('select * from public.rafiq_messages')).toMatch(/permission denied/);
  });
});

describe('what caregivers may see', () => {
  beforeEach(async () => {
    await as(null);
    await db.exec(`
      insert into public.rafiq_concerns (elder_id, started_on) values ('${ELDER}', current_date - 6);
      insert into public.rafiq_medical_files (elder_id, kind, image_path, summary_en) values ('${ELDER}', 'lab', '${ELDER}/a.jpg', 'Hb marked low');
      insert into public.rafiq_plans (elder_id, activity, description, due_at, status) values
        ('${ELDER}', 'walk', 'walk to the mosque with Hassan', now() - interval '2 hours', 'done');`);
  });

  it('concern + plans only with mood sharing, files only with image sharing', async () => {
    await as(CARER);
    expect(await q('select * from public.rafiq_concerns')).toEqual([]);
    expect(await q('select * from public.rafiq_medical_files')).toEqual([]);
    const none = await q<{ s: Record<string, any> }>(`select public.rafiq_family_summary('${ELDER}') s`);
    expect(none[0].s).toMatchObject({ mood_shared: false, images_shared: false, concern: null, plans: null, files: null });

    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = true, rafiq_mood_sharing_enabled = true where id = '${ELDER}'`);
    await as(CARER);
    expect(await q('select * from public.rafiq_concerns')).toHaveLength(1);
    expect(await q('select * from public.rafiq_medical_files')).toEqual([]);
    const mood = await q<{ s: Record<string, any> }>(`select public.rafiq_family_summary('${ELDER}') s`);
    expect(mood[0].s.concern.type).toBe('low_mood_sustained');
    expect(mood[0].s.plans).toEqual([expect.objectContaining({ activity: 'walk', status: 'done' })]);
    expect(JSON.stringify(mood[0].s)).not.toContain('mosque'); // the plan's words never leave
    expect(mood[0].s.files).toBeNull();

    await as(null);
    await db.exec(`update public.profiles set rafiq_image_sharing_enabled = true where id = '${ELDER}'`);
    await as(CARER);
    expect(await q('select * from public.rafiq_medical_files')).toHaveLength(1);
  });

  it('doctors never see any of it, even with everything shared', async () => {
    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = true, rafiq_mood_sharing_enabled = true, rafiq_image_sharing_enabled = true where id = '${ELDER}'`);
    await as(DOCTOR);
    expect(await q('select * from public.rafiq_concerns')).toEqual([]);
    expect(await q('select * from public.rafiq_medical_files')).toEqual([]);
    expect(await q('select * from public.rafiq_plans')).toEqual([]);
    expect(await fails(`select public.rafiq_family_summary('${ELDER}')`)).toMatch(/not allowed/);
  });
});

describe('daily quota', () => {
  it('150 messages a day, then no', async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_usage (elder_id, day, messages, images) values ('${ELDER}', (now() at time zone 'Africa/Cairo')::date, 149, 0)`);
    const a = await q<{ ok: boolean }>(`select public.rafiq_take_quota('${ELDER}', false) ok`);
    const b = await q<{ ok: boolean }>(`select public.rafiq_take_quota('${ELDER}', false) ok`);
    expect([a[0].ok, b[0].ok]).toEqual([true, false]);
  });

  it('15 images a day, then no', async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_usage (elder_id, day, messages, images) values ('${ELDER}', (now() at time zone 'Africa/Cairo')::date, 10, 15)`);
    expect((await q<{ ok: boolean }>(`select public.rafiq_take_quota('${ELDER}', true) ok`))[0].ok).toBe(false);
    expect((await q<{ ok: boolean }>(`select public.rafiq_take_quota('${ELDER}', false) ok`))[0].ok).toBe(true);
  });

  it('the app cannot call it (service role only)', async () => {
    await as(ELDER);
    expect(await fails(`select public.rafiq_take_quota('${ELDER}', false)`)).toMatch(/permission denied/);
  });
});

describe('rafiq-images bucket', () => {
  it('is private, JPEG only', async () => {
    const b = await q<{ public: boolean; allowed_mime_types: string[] }>("select public, allowed_mime_types from storage.buckets where id = 'rafiq-images'");
    expect(b).toEqual([{ public: false, allowed_mime_types: ['image/jpeg'] }]);
  });

  it('the elder uploads only into their own folder; caregivers never upload', async () => {
    await as(ELDER);
    await q(`insert into storage.objects (bucket_id, name) values ('rafiq-images', '${ELDER}/x.jpg')`);
    expect(await fails(`insert into storage.objects (bucket_id, name) values ('rafiq-images', '${ELDER2}/x.jpg')`)).toMatch(/row-level security/);
    await as(CARER);
    expect(await fails(`insert into storage.objects (bucket_id, name) values ('rafiq-images', '${ELDER}/y.jpg')`)).toMatch(/row-level security/);
  });

  it('caregivers see photos only with image sharing on; doctors never', async () => {
    await as(null);
    await db.exec(`insert into storage.objects (bucket_id, name) values ('rafiq-images', '${ELDER}/x.jpg')`);
    await as(CARER);
    expect(await q("select name from storage.objects where bucket_id = 'rafiq-images'")).toEqual([]);
    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = true, rafiq_image_sharing_enabled = true where id = '${ELDER}'`);
    await as(CARER);
    expect(await q("select name from storage.objects where bucket_id = 'rafiq-images'")).toHaveLength(1);
    await as(DOCTOR);
    expect(await q("select name from storage.objects where bucket_id = 'rafiq-images'")).toEqual([]);
  });
});

describe('voice', () => {
  it('voice consent needs chat on', async () => {
    await as(ELDER);
    await q('select public.set_rafiq_consent(false, false, false, true)');
    await as(null);
    expect((await q<{ v: boolean }>(`select rafiq_voice_enabled v from public.profiles where id = '${ELDER}'`))[0].v).toBe(false);
    await as(ELDER);
    await q('select public.set_rafiq_consent(true, false, false, true)');
    await as(null);
    expect((await q<{ v: boolean }>(`select rafiq_voice_enabled v from public.profiles where id = '${ELDER}'`))[0].v).toBe(true);
  });

  it('rafiq-audio is private; only the elder writes/reads their clips — never caregivers or doctors', async () => {
    const b = await q<{ public: boolean }>("select public from storage.buckets where id = 'rafiq-audio'");
    expect(b).toEqual([{ public: false }]);
    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = true, rafiq_image_sharing_enabled = true, rafiq_mood_sharing_enabled = true where id = '${ELDER}'`);
    await as(ELDER);
    await q(`insert into storage.objects (bucket_id, name) values ('rafiq-audio', '${ELDER}/v.m4a')`);
    expect(await q("select name from storage.objects where bucket_id = 'rafiq-audio'")).toHaveLength(1);
    for (const who of [CARER, DOCTOR]) {
      await as(who);
      expect(await q("select name from storage.objects where bucket_id = 'rafiq-audio'")).toEqual([]);
      expect(await fails(`insert into storage.objects (bucket_id, name) values ('rafiq-audio', '${ELDER}/z.m4a')`)).toMatch(/row-level security/);
    }
  });

  it('audio clips have their own daily cap', async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_usage (elder_id, day, messages, images, audio) values ('${ELDER}', (now() at time zone 'Africa/Cairo')::date, 10, 0, 60)`);
    expect((await q<{ ok: boolean }>(`select public.rafiq_take_quota('${ELDER}', false, true) ok`))[0].ok).toBe(false);
    expect((await q<{ ok: boolean }>(`select public.rafiq_take_quota('${ELDER}', false, false) ok`))[0].ok).toBe(true);
  });
});

describe('raise_rafiq_urgent', () => {
  it('pain after a fall: one critical alert, push to the family (never doctors), clean Arabic', async () => {
    await as(ELDER);
    const a = await q<{ id: string }>("select public.raise_rafiq_urgent('pain_after_fall') id");
    const b = await q<{ id: string }>("select public.raise_rafiq_urgent('pain_after_fall') id");
    expect(b[0].id).toBe(a[0].id); // one per 30 minutes
    await as(null);
    const alerts = await q<{ kind: string; severity: string; payload: Record<string, any> }>('select kind::text, severity::text, payload from public.health_alerts');
    expect(alerts).toEqual([{ kind: 'rafiq', severity: 'critical',
      payload: { source: 'rafiq_chat', reason: 'pain_after_fall', no_fanout: true, raised_by: ELDER } }]);
    const calls = await q<{ fn: string; body: Record<string, any> }>('select fn, body from public.test_edge_calls');
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe('notify-fanout');
    expect(calls[0].body.exclude_roles).toEqual(['doctor']);
    expect(calls[0].body.texts.en.body).toBe('Ahmed told Rafiq they are in pain after a fall. They need a medical check today. Please call them now.');
    expect(calls[0].body.texts.ar.body).toBe('Ahmed قال لرفيق إنه تعبان بعد ما وقع. محتاج كشف النهارده. من فضلك اتصل بيه دلوقتي.');
    expect(calls[0].body.texts.ar.body).not.toMatch(/Ø|Ù/); // no mojibake
  });

  it('only elders raise it, with a known reason', async () => {
    await as(CARER);
    expect(await fails("select public.raise_rafiq_urgent('pain_after_fall')")).toMatch(/elders only/);
    await as(ELDER);
    expect(await fails("select public.raise_rafiq_urgent('bored')")).toMatch(/unknown reason/);
  });
});

describe('security', () => {
  it('every function is security definer with search_path public; anon cannot run them', async () => {
    const rows = await q<{ proname: string; prosecdef: boolean; cfg: string }>(
      `select proname, prosecdef, array_to_string(proconfig, ',') cfg from pg_proc
        where proname in ('rafiq_llm_available','set_rafiq_consent','_rafiq_shared_with_me','rafiq_take_quota','raise_rafiq_urgent','rafiq_family_summary')
        order by proname`);
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r.prosecdef).toBe(true);
      expect(r.cfg).toMatch(/search_path=public/);
    }
    await db.exec('reset role; set role anon;');
    expect(await fails("select public.raise_rafiq_urgent('pain_after_fall')")).toMatch(/permission denied/);
    expect(await fails(`select public.rafiq_family_summary('${ELDER}')`)).toMatch(/permission denied/);
  });
});

describe('step34b: GLM settings, extraction on DeepSeek, error column', () => {
  it('applies twice, keeps the rest of the config, and the error column is length-limited', async () => {
    await as(null);
    const before = (await q<{ value: Record<string, any> }>("select value from public.app_config where key = 'rafiq_llm'"))[0].value;
    await db.exec(migration(STEP34B));
    await db.exec(migration(STEP34B));
    const v = (await q<{ value: Record<string, any> }>("select value from public.app_config where key = 'rafiq_llm'"))[0].value;
    expect(v.providers).toEqual([
      { name: 'deepseek', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', timeout_ms: 15000, reasoning_effort: 'none' },
      { name: 'glm', model: 'accounts/fireworks/models/glm-5p3-flash', timeout_ms: 20000, reasoning_effort: 'low', max_tokens: 800, json_mode: false },
    ]);
    expect(v.extract_model).toBe('accounts/fireworks/models/deepseek-v4p1-flash-1017');
    for (const k of ['llm_enabled', 'access', 'stt', 'daily_messages', 'max_tokens', 'history']) expect(v[k]).toEqual(before[k]);
    await db.exec(`insert into public.rafiq_llm_log (purpose, provider, status, error) values ('chat', 'glm', 'http_400', 'invalid_request_error')`);
    expect(await fails(`insert into public.rafiq_llm_log (purpose, provider, status, error) values ('chat', 'glm', 'http_400', repeat('x', 301))`))
      .toMatch(/rafiq_llm_log_error_len/);
    // still service-role only
    await as(ELDER);
    expect(await fails('select error from public.rafiq_llm_log')).toMatch(/permission denied/);
  });
});

describe('step34c: proactive messages + the concern job', () => {
  beforeAll(async () => {
    await as(null);
    await db.exec(`alter table public.profiles add column if not exists gender text;
      alter table public.profiles add column if not exists preferred_locale text;`);
    await db.exec(CRON);
    await db.exec(migration(STEP34C));
    await db.exec(migration(STEP34C)); // safe to apply twice
  });

  it('one cron job, every 30 minutes, calling rafiq-checkin', async () => {
    const jobs = await q<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'salem_rafiq_checkin'");
    expect(jobs).toHaveLength(1);
    expect(jobs[0].schedule).toBe('*/30 * * * *');
    expect(jobs[0].command).toContain("_post_edge('rafiq-checkin'");
  });

  it('settings added once, OFF until Adam says yes', async () => {
    const [{ p }] = await q<{ p: Record<string, unknown> }>("select value->'proactive' p from public.app_config where key = 'rafiq_llm'");
    expect(p).toMatchObject({ enabled: false, max_per_day: 3, quiet_start: '22:00', quiet_end: '08:00', ml_min_level: 'watch', concern_low_days: 4, concern_repeat_days: 14 });
  });

  it('candidates: chat on AND allowed (test accounts); service role only', async () => {
    await db.exec(`update public.profiles set rafiq_chat_enabled = true where id in ('${ELDER}', '${ELDER2}')`);
    const rows = await q<{ elder_id: string }>('select elder_id from public.rafiq_proactive_candidates()');
    expect(rows.map((r) => r.elder_id)).toEqual([ELDER]);          // ELDER2 is @gmail.com, not allowed
    expect(await q('select * from public.rafiq_proactive_candidates($1)', [ELDER2])).toEqual([]);
    await as(ELDER);
    expect(await fails('select * from public.rafiq_proactive_candidates()')).toMatch(/permission denied/);
    expect(await fails('select public._rafiq_llm_allowed(auth.uid())')).toMatch(/permission denied/);
    expect(await fails('select * from public.rafiq_proactive')).toMatch(/permission denied/);
  });

  it('each proactive message is sent once (unique elder + kind + ref)', async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_proactive (elder_id, kind, ref, cairo_day) values ('${ELDER}', 'ml_checkin', '2026-12-05', '2026-12-05')`);
    expect(await fails(`insert into public.rafiq_proactive (elder_id, kind, ref, cairo_day) values ('${ELDER}', 'ml_checkin', '2026-12-05', '2026-12-05')`)).toMatch(/unique|duplicate/);
    expect(await fails(`insert into public.rafiq_proactive (elder_id, kind, ref, cairo_day) values ('${ELDER}', 'spam', 'x', '2026-12-05')`)).toMatch(/check/);
  });
});

describe('step34d: Rafiq chat for caregivers', () => {
  const STEP34D = '20261205120000_step34d_rafiq_family_chat.sql';
  const CARER2 = '00000000-0000-4000-a000-0000000000c2';    // same circle, health on
  const NOHEALTH = '00000000-0000-4000-a000-0000000000c3';  // same circle, can_read_health = false
  const STRANGER = '00000000-0000-4000-a000-0000000000c4';  // family account, not in the circle
  const status = async (who: string, elder = ELDER) => {
    await as(who);
    const [{ s }] = await q<{ s: { available: boolean; enabled: boolean } }>('select public.rafiq_family_llm_status($1) s', [elder]);
    await as(null);
    return s;
  };

  beforeAll(async () => {
    await as(null);
    await db.exec(migration(STEP34D));
    await db.exec(migration(STEP34D)); // safe to apply twice
    await db.exec(`insert into public.profiles (id, display_name, role) values
        ('${CARER2}', 'Omar', 'family'), ('${NOHEALTH}', 'Hany', 'family'), ('${STRANGER}', 'Laila', 'family');
      insert into public.care_circle_members (circle_id, user_id, member_role, can_read_health, status) values
        ('${CIRCLE}', '${CARER2}', 'family', true, 'active'),
        ('${CIRCLE}', '${NOHEALTH}', 'family', false, 'active');`);
  });
  beforeEach(async () => {
    await as(null);
    await db.exec(`truncate public.rafiq_family_messages;
      update public.profiles set rafiq_chat_enabled = (id = '${ELDER}'), rafiq_family_chat_enabled = false,
        rafiq_family_ack_at = case when id = '${ELDER}' then now() end;`);
  });

  it('an elder who said yes BEFORE the family line must press شغّل again', async () => {
    await db.exec(`update public.profiles set rafiq_family_ack_at = null where id = '${ELDER}'`);   // old consent
    expect((await status(CARER)).available).toBe(false);
    await as(ELDER);
    await q('select public.set_rafiq_consent(true, false, false)');                              // Settings switch: no ack
    expect((await status(CARER)).available).toBe(false);
    await as(ELDER);
    await q('select public.set_rafiq_consent(p_chat => true, p_mood => false, p_images => false, p_family_ack => true)'); // شغّل
    expect((await status(CARER)).available).toBe(true);
    await as(ELDER);
    await q('select public.set_rafiq_consent(true, true, false)');                               // later Settings change keeps it
    expect((await status(CARER)).available).toBe(true);
    await as(ELDER);
    await q('select public.set_rafiq_consent(false, false, false)');                             // chat off clears it
    const [{ ack }] = await q<{ ack: string | null }>(`select rafiq_family_ack_at ack from public.profiles where id = '${ELDER}'`);
    expect(ack).toBeNull();
    expect((await status(CARER)).available).toBe(false);
  });

  it('there is exactly one set_rafiq_consent, still security definer', async () => {
    const rows = await q<{ n: number; d: boolean }>("select pronargs n, prosecdef d from pg_proc where proname = 'set_rafiq_consent'");
    expect(rows).toEqual([{ n: 5, d: true }]);
  });

  it('the family chat switch is added once, on, with its own history size', async () => {
    const [{ f }] = await q<{ f: unknown }>("select value->'family' f from public.app_config where key = 'rafiq_llm'");
    expect(f).toEqual({ enabled: true, history: 8 });
  });

  it('needs BOTH consents: the elder\'s chat on and the caregiver\'s own yes', async () => {
    expect(await status(CARER)).toEqual({ available: true, enabled: false });
    await as(CARER);
    await q('select public.set_rafiq_family_consent(true)');
    expect(await status(CARER)).toEqual({ available: true, enabled: true });
    await db.exec(`update public.profiles set rafiq_chat_enabled = false where id = '${ELDER}'`);   // elder turns his chat off
    expect((await status(CARER)).available).toBe(false);
  });

  it('per member: can_read_health is respected; doctors, the elder and strangers never get it', async () => {
    expect((await status(CARER2)).available).toBe(true);
    expect((await status(NOHEALTH)).available).toBe(false);
    expect((await status(DOCTOR)).available).toBe(false);
    expect((await status(ELDER)).available).toBe(false);
    expect((await status(STRANGER)).available).toBe(false);
  });

  it('test accounts only (follows the elder), and the config switches close it', async () => {
    await db.exec(`insert into public.care_circles values ('00000000-0000-4000-a000-00000000cc02', '${ELDER2}')
      on conflict do nothing;
      insert into public.care_circle_members (circle_id, user_id, member_role, can_read_health, status)
      select '00000000-0000-4000-a000-00000000cc02', '${CARER2}', 'family', true, 'active'
       where not exists (select 1 from public.care_circle_members where circle_id = '00000000-0000-4000-a000-00000000cc02');
      update public.profiles set rafiq_chat_enabled = true where id = '${ELDER2}';`);
    expect((await status(CARER2, ELDER2)).available).toBe(false);                // ELDER2 is @gmail.com
    await db.exec(`update public.app_config set value = jsonb_set(value, '{family,enabled}', 'false') where key = 'rafiq_llm'`);
    expect((await status(CARER)).available).toBe(false);
    await db.exec(`update public.app_config set value = jsonb_set(jsonb_set(value, '{family,enabled}', 'true'), '{llm_enabled}', 'false') where key = 'rafiq_llm'`);
    expect((await status(CARER)).available).toBe(false);
    await db.exec(`update public.app_config set value = jsonb_set(value, '{llm_enabled}', 'true') where key = 'rafiq_llm'`);
    expect((await status(CARER)).available).toBe(true);
  });

  it('only family accounts set the caregiver consent', async () => {
    for (const who of [ELDER, DOCTOR]) {
      await as(who);
      expect(await fails('select public.set_rafiq_family_consent(true)')).toMatch(/family only/);
    }
  });

  it('only the AUTHOR reads their thread: not the elder, not other caregivers, not doctors', async () => {
    await db.exec(`insert into public.rafiq_family_messages (author_id, elder_id, role, text) values
      ('${CARER}', '${ELDER}', 'caregiver', 'did he take his Concor?'), ('${CARER}', '${ELDER}', 'rafiq', 'Yes, at 09:00.'),
      ('${CARER2}', '${ELDER}', 'caregiver', 'omar asks');`);
    await as(CARER);
    expect((await q<{ text: string }>('select text from public.rafiq_family_messages order by created_at')).map((r) => r.text))
      .toEqual(['did he take his Concor?', 'Yes, at 09:00.']);
    await as(CARER2);
    expect((await q<{ text: string }>('select text from public.rafiq_family_messages')).map((r) => r.text)).toEqual(['omar asks']);
    for (const who of [ELDER, DOCTOR, NOHEALTH, STRANGER]) {
      await as(who);
      expect(await q('select * from public.rafiq_family_messages')).toEqual([]);
    }
  });

  it('losing the health permission hides the old thread too', async () => {
    await db.exec(`insert into public.rafiq_family_messages (author_id, elder_id, role, text) values ('${CARER2}', '${ELDER}', 'caregiver', 'x');
      update public.care_circle_members set can_read_health = false where user_id = '${CARER2}' and circle_id = '${CIRCLE}';`);
    await as(CARER2);
    expect(await q('select * from public.rafiq_family_messages')).toEqual([]);
    await as(null);
    await db.exec(`update public.care_circle_members set can_read_health = true where user_id = '${CARER2}' and circle_id = '${CIRCLE}'`);
  });

  it('nobody writes the thread directly; the author can delete it', async () => {
    await as(CARER);
    expect(await fails(`insert into public.rafiq_family_messages (author_id, elder_id, role, text) values ('${CARER}', '${ELDER}', 'caregiver', 'x')`))
      .toMatch(/permission denied/);
    await as(null);
    await db.exec(`insert into public.rafiq_family_messages (author_id, elder_id, role, text) values ('${CARER}', '${ELDER}', 'caregiver', 'x')`);
    await as(CARER);
    await q('delete from public.rafiq_family_messages');
    await as(null);
    expect(await q('select * from public.rafiq_family_messages')).toEqual([]);
  });

  it('anon can run neither function', async () => {
    await as(null);
    await db.exec('set role anon');
    expect(await fails(`select public.rafiq_family_llm_status('${ELDER}')`)).toMatch(/permission denied/);
    expect(await fails('select public.set_rafiq_family_consent(true)')).toMatch(/permission denied/);
    await db.exec('reset role');
  });
});

describe('step34e: Rafiq actions (drafts + relay)', () => {
  const STEP34E = '20261207090000_step34e_rafiq_actions.sql';
  beforeAll(async () => {
    await as(null);
    await db.exec(migration(STEP34E));
    await db.exec(migration(STEP34E)); // safe to apply twice
  });

  it('a caregiver\'s message can be a Rafiq row of kind relay; other kinds still refused', async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_messages (elder_id, role, kind, text) values ('${ELDER}', 'rafiq', 'relay', 'Mona says: hi')`);
    expect(await fails(`insert into public.rafiq_messages (elder_id, role, kind, text) values ('${ELDER}', 'rafiq', 'spam', 'x')`)).toMatch(/check/);
    // the elder reads it (own rows), the caregiver never does
    await as(ELDER);
    expect((await q<{ n: number }>(`select count(*)::int n from public.rafiq_messages where kind = 'relay'`))[0].n).toBe(1);
    await as(CARER);
    expect((await q<{ n: number }>(`select count(*)::int n from public.rafiq_messages`))[0].n).toBe(0);
    await as(null);
  });

  it('drafts: server only, one open draft per person', async () => {
    await as(null);
    await db.exec(`insert into public.rafiq_actions (author_id, elder_id, kind, draft) values ('${ELDER}', '${ELDER}', 'add_medicine', '{"name":"Concor"}')`);
    expect(await fails(`insert into public.rafiq_actions (author_id, elder_id, kind) values ('${ELDER}', '${ELDER}', 'message_member')`)).toMatch(/unique|duplicate/);
    expect(await fails(`insert into public.rafiq_actions (author_id, elder_id, kind) values ('${CARER}', '${ELDER}', 'pay_bills')`)).toMatch(/check/);
    for (const who of [ELDER, CARER]) {
      await as(who);
      expect(await fails('select * from public.rafiq_actions')).toMatch(/permission denied/);
      expect(await fails(`insert into public.rafiq_actions (author_id, elder_id, kind) values ('${who}', '${ELDER}', 'add_medicine')`)).toMatch(/permission denied/);
    }
    await as(null);
  });
});

describe('step37a: "did he eat?" — only after the elder\'s yes', () => {
  const STEP37A = '20261214090000_step37a_rafiq_ate.sql';
  const ate = async () => (await q<{ r: { shared: boolean; meals?: { food: string | null }[] } }>(`select public.rafiq_family_ate('${ELDER}') r`))[0].r;
  let msg = '';
  beforeAll(async () => {
    await as(null);
    await db.exec(migration(STEP37A));
    await db.exec(migration(STEP37A)); // safe to apply twice
  });
  beforeEach(async () => {
    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = true where id = '${ELDER}'`);
    await db.exec(`update public.care_circle_members set can_read_health = true, status = 'active' where circle_id = '${CIRCLE}'`);
    msg = (await q<{ id: string }>(`insert into public.rafiq_messages (elder_id, role, text) values ('${ELDER}', 'elder', 'كلت كشري') returning id`))[0].id;
    await db.exec(`insert into public.rafiq_ate (elder_id, message_id, day, ate, food) values ('${ELDER}', '${msg}', (now() at time zone 'Africa/Cairo')::date, true, 'كشري')`);
  });

  it('not asked yet: not shared, even if a row exists', async () => {
    await as(CARER);
    expect(await ate()).toEqual({ shared: false });
  });
  it('only the elder can say yes', async () => {
    await as(CARER);
    expect(await fails('select public.set_rafiq_meals_sharing(true)')).toMatch(/elders only/);
    await as(ELDER);
    await q('select public.set_rafiq_meals_sharing(true)');
    await as(null);
    expect((await q<{ id: string }>(`select id from public.profiles where rafiq_meals_sharing`)).map((r) => r.id)).toEqual([ELDER]);
  });
  it('then a family member with the health permission reads the fact, not the message; doctors and others never', async () => {
    await as(CARER);
    expect((await ate()).meals).toMatchObject([{ food: 'كشري' }]);
    expect(await q('select * from public.rafiq_messages')).toEqual([]);
    for (const who of [DOCTOR, ELDER2]) { await as(who); expect(await fails(`select public.rafiq_family_ate('${ELDER}')`)).toMatch(/not allowed/); }
    await as(null);
    await db.exec(`update public.care_circle_members set can_read_health = false where user_id = '${CARER}' and circle_id = '${CIRCLE}'`);
    await as(CARER);
    expect(await fails(`select public.rafiq_family_ate('${ELDER}')`)).toMatch(/not allowed/);
    await as(null);
    await db.exec(`update public.care_circle_members set can_read_health = true where user_id = '${CARER}' and circle_id = '${CIRCLE}'`);
  });
  it('nobody reads or writes the table directly; anon runs nothing', async () => {
    for (const who of [ELDER, CARER]) { await as(who); expect(await fails('select * from public.rafiq_ate')).toMatch(/permission denied/); }
    await as(null);
    await db.exec('set role anon');
    expect(await fails(`select public.rafiq_family_ate('${ELDER}')`)).toMatch(/permission denied/);
    expect(await fails('select public.set_rafiq_meals_sharing(true)')).toMatch(/permission denied/);
    await db.exec('reset role');
  });
  it('chat switched off hides it; deleting the chat message deletes the fact; a no deletes them all', async () => {
    const n = async () => { await as(null); return (await q<{ n: number }>('select count(*)::int n from public.rafiq_ate'))[0].n; };
    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = false where id = '${ELDER}'`);
    await as(CARER);
    expect(await ate()).toEqual({ shared: false });
    await as(null);
    await db.exec(`update public.profiles set rafiq_chat_enabled = true where id = '${ELDER}'`);
    await db.exec(`delete from public.rafiq_messages where id = '${msg}'`);
    expect(await n()).toBe(0);
    msg = (await q<{ id: string }>(`insert into public.rafiq_messages (elder_id, role, text) values ('${ELDER}', 'elder', 'x') returning id`))[0].id;
    await db.exec(`insert into public.rafiq_ate (elder_id, message_id, day, ate) values ('${ELDER}', '${msg}', current_date, true)`);
    await as(ELDER);
    await q('select public.set_rafiq_meals_sharing(false)');
    expect(await n()).toBe(0);
    await as(CARER);
    expect(await ate()).toEqual({ shared: false });
    await as(null);
  });
  it('the question is an allowed draft kind; old kinds still are', async () => {
    await as(null);
    await db.exec(`update public.rafiq_actions set status = 'cancelled'`);
    await db.exec(`insert into public.rafiq_actions (author_id, elder_id, kind) values ('${ELDER}', '${ELDER}', 'share_meals')`);
    await db.exec(`insert into public.rafiq_actions (author_id, elder_id, kind) values ('${CARER}', '${ELDER}', 'add_meals')`);
  });
});
