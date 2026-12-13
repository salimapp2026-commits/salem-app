// step36a: Medicines as in the Figma "Medication schedule" frame. A medicine has a note, a
// "Remind me" switch (an unanswered dose is pushed again every 15 min, at most 3 pushes) and a
// "Tell my main caregiver" switch (the one missed-dose push). Its times can be changed. Only
// the elder and the primary caretaker may change any of it; the cron functions stay locked.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { asUser, migration } from './harness';

const STEP32I = '20261104090000_step32i_add_medicine.sql';
const STEP36A = '20261211090000_step36a_medicine_schedule.sql';
const ELDER = '00000000-0000-0000-0000-0000000000e1';
const PRIMARY = '00000000-0000-0000-0000-0000000000c1';
const FAMILY = '00000000-0000-0000-0000-0000000000f1';
const DOCTOR = '00000000-0000-0000-0000-0000000000d1';
const STRANGER = '00000000-0000-0000-0000-0000000000ff';

// The live shapes (as step32i's test) plus app_config, _reminder_cfg and stubs for the
// push sender and Rafiq's reminder lines.
const LIVE = `
create function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
create type public.circle_member_role as enum ('primary_caretaker','family','doctor');
create type public.circle_member_status as enum ('pending','active','removed');
create type public.reminder_kind as enum ('medication','meal','appointment','custom');
create type public.reminder_event_status as enum ('pending','done','skipped','snoozed','missed');
create table public.profiles (id uuid primary key, role text, display_name text, timezone text default 'UTC');
create table public.care_circles (id uuid primary key default gen_random_uuid(), elder_id uuid not null unique);
create table public.care_circle_members (circle_id uuid, user_id uuid, member_role public.circle_member_role,
  status public.circle_member_status default 'active');
create table public.reminders (id uuid primary key default uuid_generate_v4(), elder_id uuid not null,
  kind public.reminder_kind not null, title text not null, rrule text, local_time time, next_run_at timestamptz,
  medication_id uuid, voice_message_path text, active boolean not null default true, created_by uuid,
  created_at timestamptz not null default now());
create table public.reminder_events (id bigserial primary key, reminder_id uuid, elder_id uuid, scheduled_at timestamptz,
  status public.reminder_event_status default 'pending', responded_at timestamptz, responded_by uuid, notes text,
  dispatched_at timestamptz, reminders_sent smallint not null default 0, next_reminder_at timestamptz,
  missed_notified_at timestamptz);
create function public.is_in_circle(p_elder_id uuid) returns boolean language sql stable security definer
set search_path to 'public' as $$
  select exists (select 1 from public.care_circle_members m join public.care_circles c on c.id = m.circle_id
                  where c.elder_id = p_elder_id and m.user_id = auth.uid() and m.status = 'active');
$$;
create function public._reminder_next_local_time_run(p_elder_id uuid, p_local_time time, p_after timestamptz)
returns timestamptz language plpgsql stable set search_path to 'public' as $$
declare v_tz text; v_local_date date; v_candidate timestamptz;
begin
  select p.timezone into v_tz from public.profiles p where p.id = p_elder_id;
  if v_tz is null or not exists (select 1 from pg_timezone_names z where z.name = v_tz) then v_tz := 'Africa/Cairo'; end if;
  v_local_date := (p_after at time zone v_tz)::date;
  v_candidate := ((v_local_date::text || ' ' || p_local_time::text)::timestamp at time zone v_tz);
  if v_candidate <= p_after then
    v_candidate := (((v_local_date + 1)::text || ' ' || p_local_time::text)::timestamp at time zone v_tz);
  end if;
  return v_candidate;
end; $$;
alter table public.reminders enable row level security;
create policy reminders_rw on public.reminders for all
  using (elder_id = auth.uid() or public.is_in_circle(elder_id))
  with check (elder_id = auth.uid() or public.is_in_circle(elder_id));

create table public.app_config (key text primary key, value jsonb, description text);
insert into public.app_config values ('reminders',
  '{"later_minutes": 60, "max_reminders": 3, "not_yet_minutes": 15, "missed_after_minutes": 60, "missed_notify_primary": true}', null);
create function public._reminder_cfg(p_key text, p_default int) returns int language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce((select (value->>p_key)::int from public.app_config where key = 'reminders'), p_default);
$$;
create table public.test_edge_calls (n bigserial primary key, fn text not null, body jsonb not null);
create function public._post_edge(p_fn text, p_body jsonb) returns void language plpgsql as $$
begin insert into public.test_edge_calls (fn, body) values (p_fn, p_body); end; $$;
create function public._rafiq_pick(p_key text, p_lang text) returns text language sql as $$ select null::text $$;
create function public._rafiq_fill(p_tpl text, p_name text, p_med text, p_time text) returns text language sql as
  $$ select replace(replace(p_tpl, '{med}', coalesce(p_med, '')), '{time}', coalesce(p_time, '')) $$;
`;

let db: PGlite;
const q = <T>(sql: string, args: unknown[] = []) => db.query<T>(sql, args).then((r) => r.rows);
const as = <T>(who: string, sql: string, args: unknown[] = []) => asUser(db, who, () => q<T>(sql, args));
const add = (who: string, times: string[], notes: string | null = null) =>
  as<{ ids: string[] }>(who, `select public.add_medicine($1, 'Concor', '5 mg', $2::time[], $3) ids`,
    [ELDER, `{${times.join(',')}}`, notes]).then((r) => r[0].ids);
const pushes = async () => (await q<{ n: number }>(`select count(*)::int n from public.test_edge_calls`))[0].n;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(LIVE);
  await db.exec(migration(STEP32I));
  await db.exec(migration(STEP36A));
  await db.exec(migration(STEP36A));   // safe to apply twice
}, 60_000);

beforeEach(async () => {
  await db.exec(`
    truncate public.profiles, public.care_circles, public.care_circle_members, public.reminders,
      public.reminder_events, public.test_edge_calls restart identity;
    insert into public.profiles (id, role, display_name, timezone) values
      ('${ELDER}', 'elder', 'Mona Adel', 'Africa/Cairo'), ('${PRIMARY}', 'caregiver', 'Omar', 'Africa/Cairo'),
      ('${FAMILY}', 'caregiver', 'Sara', 'Africa/Cairo'), ('${DOCTOR}', 'doctor', 'Dr Ali', 'Africa/Cairo'),
      ('${STRANGER}', 'caregiver', 'X', 'Africa/Cairo');
    insert into public.care_circles (id, elder_id) values ('00000000-0000-0000-0000-00000000aa01', '${ELDER}');
    insert into public.care_circle_members (circle_id, user_id, member_role, status) values
      ('00000000-0000-0000-0000-00000000aa01', '${PRIMARY}', 'primary_caretaker', 'active'),
      ('00000000-0000-0000-0000-00000000aa01', '${FAMILY}', 'family', 'active'),
      ('00000000-0000-0000-0000-00000000aa01', '${DOCTOR}', 'doctor', 'active');
  `);
});

describe('step36a grants', () => {
  it('the app may call the new functions; the cron functions and the helper stay locked', async () => {
    const can = async (role: string, sig: string) => (await q<{ ok: boolean }>(
      `select has_function_privilege('${role}', '${sig}', 'execute') ok`))[0].ok;
    for (const sig of [
      'public.add_medicine(uuid, text, text, time[], text)',
      'public.set_medicine_time(uuid, time)',
      'public.set_medicine_settings(uuid[], boolean, boolean)',
      'public.set_medicine_notes(uuid[], text)',
      'public.medicine_reminder_rules()',
    ]) {
      expect(await can('authenticated', sig), sig).toBe(true);
      expect(await can('anon', sig), sig).toBe(false);
    }
    for (const sig of ['public.dispatch_due_reminders(integer)', 'public.expire_stale_reminder_events()',
      'public._medicine_rows_i_manage(uuid[])']) {
      expect(await can('authenticated', sig), sig).toBe(false);
      expect(await can('anon', sig), sig).toBe(false);
    }
  });
  it('the old 4-argument add_medicine call still works (the app before this build)', async () => {
    const r = await as<{ ids: string[] }>(ELDER, `select public.add_medicine($1, 'Aspirin', null, '{09:00}'::time[]) ids`, [ELDER]);
    expect(r[0].ids).toHaveLength(1);
  });
});

describe('notes and switches', () => {
  it('a new medicine keeps its note; both switches start on', async () => {
    await add(ELDER, ['08:00', '20:00'], 'One tablet after breakfast');
    expect(await q(`select notes, remind_again, notify_caretaker from public.reminders`)).toEqual([
      { notes: 'One tablet after breakfast', remind_again: true, notify_caretaker: true },
      { notes: 'One tablet after breakfast', remind_again: true, notify_caretaker: true },
    ]);
  });
  it('the elder and primary caretaker change them; family, doctor and strangers cannot', async () => {
    const ids = await add(ELDER, ['08:00']);
    await as(PRIMARY, `select public.set_medicine_settings($1::uuid[], false, null)`, [`{${ids}}`]);
    await as(ELDER, `select public.set_medicine_notes($1::uuid[], 'After lunch')`, [`{${ids}}`]);
    expect(await q(`select notes, remind_again, notify_caretaker from public.reminders`))
      .toEqual([{ notes: 'After lunch', remind_again: false, notify_caretaker: true }]);
    for (const who of [FAMILY, DOCTOR, STRANGER]) {
      await expect(as(who, `select public.set_medicine_settings($1::uuid[], true, false)`, [`{${ids}}`]), who).rejects.toThrow(/no permission/);
      await expect(as(who, `select public.set_medicine_notes($1::uuid[], 'x')`, [`{${ids}}`]), who).rejects.toThrow(/no permission/);
      await expect(as(who, `select public.set_medicine_time($1, '09:00')`, [ids[0]]), who).rejects.toThrow(/no permission/);
    }
    await expect(as(ELDER, `select public.set_medicine_notes($1::uuid[], $2)`, [`{${ids}}`, 'x'.repeat(81)])).rejects.toThrow(/invalid notes/);
  });
  it('the rules give the real minutes', async () => {
    expect((await as<{ r: unknown }>(ELDER, `select public.medicine_reminder_rules() r`))[0].r)
      .toEqual({ again_minutes: 15, max_reminders: 3, missed_minutes: 60, notify_on: true });
  });
});

describe('set_medicine_time', () => {
  it('moves the time: the unsent dose goes, the next one is at the new time, the id stays', async () => {
    const [id] = await add(ELDER, ['08:00']);
    await as(PRIMARY, `select public.set_medicine_time($1, '09:30')`, [id]);
    const ev = await q<{ t: string; n: number }>(
      `select to_char(scheduled_at at time zone 'Africa/Cairo', 'HH24:MI') t, count(*) over ()::int n from public.reminder_events where reminder_id = $1`, [id]);
    expect(ev).toEqual([{ t: '09:30', n: 1 }]);
    expect(await q(`select id, local_time::text t from public.reminders`)).toEqual([{ id, t: '09:30:00' }]);
  });
  it('a dose already pushed keeps its life; the same medicine cannot have a time twice', async () => {
    const [a] = await add(ELDER, ['08:00', '20:00']);
    await db.exec(`insert into public.reminder_events (reminder_id, elder_id, scheduled_at, status, reminders_sent, dispatched_at)
                   values ('${a}', '${ELDER}', now() - interval '5 minutes', 'pending', 1, now() - interval '5 minutes')`);
    await as(ELDER, `select public.set_medicine_time($1, '10:00')`, [a]);
    expect((await q<{ n: number }>(`select count(*)::int n from public.reminder_events where reminder_id = $1 and reminders_sent = 1`, [a]))[0].n).toBe(1);
    await expect(as(ELDER, `select public.set_medicine_time($1, '20:00')`, [a])).rejects.toThrow(/time taken/);
  });
  it('the same time twice (a retried Send) changes nothing and is not an error', async () => {
    const [id] = await add(ELDER, ['08:00']);
    await as(PRIMARY, `select public.set_medicine_time($1, '09:30')`, [id]);
    const before = await q(`select id, scheduled_at, status from public.reminder_events where reminder_id = $1 order by id`, [id]);
    await as(PRIMARY, `select public.set_medicine_time($1, '09:30')`, [id]);
    expect(await q(`select id, scheduled_at, status from public.reminder_events where reminder_id = $1 order by id`, [id])).toEqual(before);
    expect(await q(`select local_time::text t from public.reminders where id = $1`, [id])).toEqual([{ t: '09:30:00' }]);
  });
});

describe('dispatch and missed', () => {
  const due = async (remindAgain: boolean, notify = true) => {
    const [id] = await add(ELDER, ['08:00']);
    await db.exec(`update public.reminders set remind_again = ${remindAgain}, notify_caretaker = ${notify};
                   delete from public.reminder_events;
                   insert into public.reminder_events (reminder_id, elder_id, scheduled_at, status)
                   values ('${id}', '${ELDER}', now() - interval '1 minute', 'pending')`);
    return id;
  };
  it('"Remind me" on: an unanswered dose is due again in 15 minutes, at most 3 pushes', async () => {
    await due(true);
    await q(`select public.dispatch_due_reminders()`);
    const [e] = await q<{ sent: number; again: number }>(
      `select reminders_sent sent, round(extract(epoch from next_reminder_at - now()) / 60)::int again from public.reminder_events`);
    expect(e).toEqual({ sent: 1, again: 15 });
    // The 2nd and 3rd pushes; after the 3rd nothing more is planned.
    for (const n of [2, 3]) {
      await db.exec(`update public.reminder_events set next_reminder_at = now() - interval '1 second', dispatched_at = now() - interval '16 minutes'`);
      await q(`select public.dispatch_due_reminders()`);
      expect((await q<{ s: number }>(`select reminders_sent s from public.reminder_events`))[0].s).toBe(n);
    }
    const last = await q<{ planned: boolean }>(`select next_reminder_at > now() planned from public.reminder_events`);
    expect(last[0].planned).toBe(false);
    await q(`select public.dispatch_due_reminders()`);
    expect(await pushes()).toBe(3);
  });
  it('"Remind me" off: one push, as before', async () => {
    await due(false);
    await q(`select public.dispatch_due_reminders()`);
    expect(await q(`select reminders_sent, next_reminder_at from public.reminder_events`))
      .toEqual([{ reminders_sent: 1, next_reminder_at: null }]);
  });
  it('"Tell my main caregiver" decides the missed-dose push', async () => {
    for (const notify of [true, false]) {
      await db.exec(`truncate public.test_edge_calls`);
      await due(false, notify);
      await db.exec(`update public.reminder_events set scheduled_at = now() - interval '2 hours'`);
      expect(Number((await q<{ n: number }>(`select public.expire_stale_reminder_events() n`))[0].n)).toBe(1);
      const calls = await q<{ kind: string }>(`select body->>'source_kind' kind from public.test_edge_calls`);
      expect(calls, String(notify)).toEqual(notify ? [{ kind: 'reminder_missed' }] : []);
      await db.exec(`delete from public.reminders`);
    }
  });
  it('meals are untouched: one push, never planned again', async () => {
    await db.exec(`insert into public.reminders (id, elder_id, kind, title, local_time)
                   values ('00000000-0000-0000-0000-0000000000a1', '${ELDER}', 'meal', 'Fish', '14:00');
                   insert into public.reminder_events (reminder_id, elder_id, scheduled_at, status)
                   values ('00000000-0000-0000-0000-0000000000a1', '${ELDER}', now() - interval '1 minute', 'pending')`);
    await q(`select public.dispatch_due_reminders()`);
    expect(await q(`select reminders_sent, next_reminder_at from public.reminder_events`))
      .toEqual([{ reminders_sent: 1, next_reminder_at: null }]);
  });
});
