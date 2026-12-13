// step36b: the doctor directory. Only doctors who turned "List me" on show, only to people
// who are signed in, with only name / specialty / clinic address; the two flags say whether
// the doctor is in the caller's circle and whether they have talked.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { asUser, migration } from './harness';

const STEP36B = '20261211120000_step36b_doctor_directory.sql';
const ELDER = '00000000-0000-0000-0000-0000000000e1';
const PRIMARY = '00000000-0000-0000-0000-0000000000c1';
const DR_IN = '00000000-0000-0000-0000-0000000000d1';    // listed, in the elder's circle
const DR_OUT = '00000000-0000-0000-0000-0000000000d2';   // listed, not in any circle
const DR_HIDDEN = '00000000-0000-0000-0000-0000000000d3'; // not listed
const STRANGER = '00000000-0000-0000-0000-0000000000ff';

// The live shapes (read from the project's catalog on 2026-12-11), reduced to what step36b uses.
const LIVE = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
create type public.user_role as enum ('elder', 'caregiver', 'doctor');
create type public.circle_member_role as enum ('primary_caretaker', 'family', 'doctor');
create type public.circle_member_status as enum ('pending', 'active', 'removed');
create table public.profiles (id uuid primary key, role public.user_role, display_name text, phone_e164 text,
  license_number text, specialty text, date_of_birth date);
alter table public.profiles enable row level security;
create policy profiles_self_rw on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());
create table public.care_circles (id uuid primary key default gen_random_uuid(), elder_id uuid not null unique);
create table public.care_circle_members (circle_id uuid, user_id uuid, member_role public.circle_member_role,
  status public.circle_member_status default 'active');
create table public.conversation_participants (conversation_id uuid, user_id uuid);
`;

let db: PGlite;
const q = <T>(sql: string, args: unknown[] = []) => db.query<T>(sql, args).then((r) => r.rows);
const as = <T>(who: string, sql: string, args: unknown[] = []) => asUser(db, who, () => q<T>(sql, args));
type Row = { id: string; name: string; specialty: string | null; clinic_address: string | null; in_my_circle: boolean; messaged: boolean };
const dir = (who: string, query: string | null = null) =>
  as<Row>(who, `select * from public.doctor_directory($1)`, [query]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(LIVE);
  await db.exec(migration(STEP36B));
  await db.exec(migration(STEP36B));   // safe to apply twice
}, 60_000);

beforeEach(async () => {
  await db.exec(`
    truncate public.profiles, public.care_circles, public.care_circle_members, public.conversation_participants;
    insert into public.profiles (id, role, display_name, phone_e164, license_number, specialty, clinic_address, directory_listed) values
      ('${ELDER}', 'elder', 'Hassan', '+201000000001', null, null, null, true),
      ('${PRIMARY}', 'caregiver', 'Omar', '+201000000002', null, null, null, true),
      ('${DR_IN}', 'doctor', 'Dr Laila Mansour', '+201000000003', 'L-1', 'Cardiology', 'Heliopolis, Cairo', true),
      ('${DR_OUT}', 'doctor', 'Dr Karim 100%_sure', '+201000000004', 'L-2', 'Internal Medicine', 'Smouha, Alexandria', true),
      ('${DR_HIDDEN}', 'doctor', 'Dr Hidden', '+201000000005', 'L-3', 'Surgery', 'Maadi', false),
      ('${STRANGER}', 'caregiver', 'X', null, null, null, null, false);
    insert into public.care_circles (id, elder_id) values ('00000000-0000-0000-0000-00000000aa01', '${ELDER}');
    insert into public.care_circle_members (circle_id, user_id, member_role, status) values
      ('00000000-0000-0000-0000-00000000aa01', '${PRIMARY}', 'primary_caretaker', 'active'),
      ('00000000-0000-0000-0000-00000000aa01', '${DR_IN}', 'doctor', 'active');
    insert into public.conversation_participants values
      ('00000000-0000-0000-0000-0000000c0001', '${PRIMARY}'), ('00000000-0000-0000-0000-0000000c0001', '${DR_IN}');
  `);
});

describe('step36b doctor_directory', () => {
  it('lists only doctors who turned listing on (never elders or caregivers, even with the flag)', async () => {
    const rows = await dir(STRANGER);
    expect(rows.map((r) => r.id).sort()).toEqual([DR_IN, DR_OUT].sort());
  });

  it('returns only the public fields — no phone, license or birthday', async () => {
    const rows = await dir(STRANGER);
    expect(Object.keys(rows[0]).sort()).toEqual(['clinic_address', 'id', 'in_my_circle', 'messaged', 'name', 'specialty']);
    expect(rows.find((r) => r.id === DR_IN)).toMatchObject({ name: 'Dr Laila Mansour', specialty: 'Cardiology', clinic_address: 'Heliopolis, Cairo' });
  });

  it('the profiles table itself stays closed to a stranger', async () => {
    expect(await as(STRANGER, `select id from public.profiles where id = $1`, [DR_IN])).toHaveLength(0);
  });

  it('in_my_circle for the elder and the circle’s members; messaged only where they share a conversation', async () => {
    const byElder = await dir(ELDER);
    expect(byElder.find((r) => r.id === DR_IN)).toMatchObject({ in_my_circle: true, messaged: false });
    expect(byElder.find((r) => r.id === DR_OUT)).toMatchObject({ in_my_circle: false, messaged: false });
    const byPrimary = await dir(PRIMARY);
    expect(byPrimary.find((r) => r.id === DR_IN)).toMatchObject({ in_my_circle: true, messaged: true });
    const byStranger = await dir(STRANGER);
    expect(byStranger.every((r) => !r.in_my_circle && !r.messaged)).toBe(true);
  });

  it('a removed doctor no longer counts as in the circle', async () => {
    await db.exec(`update public.care_circle_members set status = 'removed' where user_id = '${DR_IN}'`);
    expect((await dir(ELDER)).find((r) => r.id === DR_IN)?.in_my_circle).toBe(false);
  });

  it('searches name, specialty and clinic, any case; % and _ are plain letters', async () => {
    expect((await dir(STRANGER, 'cardio')).map((r) => r.id)).toEqual([DR_IN]);
    expect((await dir(STRANGER, 'ALEXANDRIA')).map((r) => r.id)).toEqual([DR_OUT]);
    expect((await dir(STRANGER, 'laila')).map((r) => r.id)).toEqual([DR_IN]);
    expect((await dir(STRANGER, '%')).map((r) => r.id)).toEqual([DR_OUT]);
    expect((await dir(STRANGER, '_')).map((r) => r.id)).toEqual([DR_OUT]);
    expect(await dir(STRANGER, 'surgery')).toHaveLength(0);   // the unlisted surgeon
    expect(await dir(STRANGER, '   ')).toHaveLength(2);       // blank = everyone listed
  });

  it('nothing for someone not signed in, and anon may not call it', async () => {
    await db.exec(`set role authenticated;`);
    expect(await q(`select * from public.doctor_directory(null)`)).toHaveLength(0);
    await db.exec(`reset role;`);
    const can = async (role: string) => (await q<{ ok: boolean }>(
      `select has_function_privilege('${role}', 'public.doctor_directory(text)', 'execute') ok`))[0].ok;
    expect(await can('authenticated')).toBe(true);
    expect(await can('anon')).toBe(false);
  });

  it('a doctor turns listing on and writes the clinic; nobody can change someone else’s', async () => {
    await as(DR_HIDDEN, `update public.profiles set directory_listed = true, clinic_address = 'Maadi, Road 9' where id = $1`, [DR_HIDDEN]);
    expect((await dir(STRANGER, 'maadi')).map((r) => r.clinic_address)).toEqual(['Maadi, Road 9']);
    await as(STRANGER, `update public.profiles set directory_listed = false where id = $1`, [DR_IN]);
    expect((await dir(ELDER)).some((r) => r.id === DR_IN)).toBe(true);
  });

  it('the clinic address is at most 200 characters', async () => {
    await expect(as(DR_IN, `update public.profiles set clinic_address = $2 where id = $1`, [DR_IN, 'x'.repeat(201)]))
      .rejects.toThrow(/profiles_clinic_address_len/);
  });
});
