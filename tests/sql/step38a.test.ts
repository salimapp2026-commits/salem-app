// step38a + step38b: the doctor's subscription. The doctor sets the price; the family sees price + 15 %;
// only the primary caretaker can subscribe, never the elder; a real doctor still needs the code;
// only Salem's own demo doctors join at once; nobody can read the subscriptions table.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { asUser, migration } from './harness';

const ELDER = '00000000-0000-0000-0000-0000000000e1';
const PRIMARY = '00000000-0000-0000-0000-0000000000c1';
const FAMILY = '00000000-0000-0000-0000-0000000000c2';
const REAL = '00000000-0000-0000-0000-0000000000d1';
const DEMO = '00000000-0000-0000-0000-0000000000d2';
const NO_PRICE = '00000000-0000-0000-0000-0000000000d3';
const HIDDEN = '00000000-0000-0000-0000-0000000000d4';
const SELF_FLAGGED = '00000000-0000-0000-0000-0000000000d5';
const CIRCLE = '00000000-0000-0000-0000-00000000aa01';

const LIVE = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
create table auth.users (id uuid primary key, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
create type public.user_role as enum ('elder', 'caregiver', 'doctor');
create type public.circle_member_role as enum ('primary_caretaker', 'family', 'doctor');
create type public.circle_member_status as enum ('pending', 'active', 'removed');
create table public.profiles (id uuid primary key, role public.user_role, display_name text, specialty text);
alter table public.profiles enable row level security;
create policy profiles_self_rw on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());
create table public.care_circles (id uuid primary key default gen_random_uuid(), elder_id uuid not null unique);
create table public.care_circle_members (id uuid primary key default gen_random_uuid(), circle_id uuid not null, user_id uuid not null,
  member_role public.circle_member_role not null, can_read_health boolean not null default true, can_read_location boolean not null default false,
  can_chat boolean not null default true, can_call boolean not null default true, can_manage_circle boolean not null default false,
  status public.circle_member_status not null default 'pending', invited_by uuid, created_at timestamptz not null default now(),
  unique (circle_id, user_id));
create table public.conversation_participants (conversation_id uuid, user_id uuid);
`;

let db: PGlite;
const q = <T>(sql: string, args: unknown[] = []) => db.query<T>(sql, args).then((r) => r.rows);
const as = <T>(who: string, sql: string, args: unknown[] = []) => asUser(db, who, () => q<T>(sql, args));
const subscribe = (who: string, doctor: string, elder: string | null = null) =>
  as<{ r: string }>(who, 'select public.subscribe_to_doctor($1, $2) as r', [doctor, elder]).then((x) => x[0]?.r);
const member = (id: string) => q<Record<string, unknown>>('select * from public.care_circle_members where user_id = $1', [id]).then((r) => r[0]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(LIVE);
  await db.exec(migration('20261211120000_step36b_doctor_directory.sql'));
  await db.exec(migration('20261214120000_step38a_doctor_subscription.sql'));
  await db.exec(migration('20261214120000_step38a_doctor_subscription.sql'));   // safe to apply twice
  await db.exec(migration('20261214180000_step38b_caregiver_pays.sql'));
}, 60_000);

beforeEach(async () => {
  await db.exec(`
    truncate public.profiles, public.care_circles, public.care_circle_members, public.doctor_subscriptions, auth.users cascade;
    insert into auth.users values ('${REAL}', '{}', '{}'), ('${DEMO}', '{"demo": true}', '{}'), ('${NO_PRICE}', '{}', '{}'),
      ('${HIDDEN}', '{"demo": true}', '{}'), ('${SELF_FLAGGED}', '{}', '{"demo": true}');
    insert into public.profiles (id, role, display_name, directory_listed, subscription_price_egp, qualifications) values
      ('${ELDER}', 'elder', 'Hassan', false, null, null), ('${PRIMARY}', 'caregiver', 'Omar', false, null, null), ('${FAMILY}', 'caregiver', 'Salma', false, null, null),
      ('${REAL}', 'doctor', 'Dr Real', true, 1000, 'MD, 20 years'), ('${DEMO}', 'doctor', 'Dr Demo', true, 300, null),
      ('${NO_PRICE}', 'doctor', 'Dr No Price', true, null, null), ('${HIDDEN}', 'doctor', 'Dr Hidden', false, 300, null),
      ('${SELF_FLAGGED}', 'doctor', 'Dr Self', true, 300, null);
    insert into public.care_circles (id, elder_id) values ('${CIRCLE}', '${ELDER}');
    insert into public.care_circle_members (circle_id, user_id, member_role, status, can_manage_circle) values
      ('${CIRCLE}', '${PRIMARY}', 'primary_caretaker', 'active', true), ('${CIRCLE}', '${FAMILY}', 'family', 'active', false);
  `);
});

describe('step38a doctor subscription', () => {
  it('the directory shows what the family pays: the doctor’s price + 15 %', async () => {
    const rows = await as<{ name: string; price_egp: number | null; qualifications: string | null }>(ELDER, 'select * from public.doctor_directory(null)');
    expect(Object.fromEntries(rows.map((r) => [r.name, r.price_egp]))).toEqual({ 'Dr Real': 1150, 'Dr Demo': 345, 'Dr No Price': null, 'Dr Self': 345 });
    expect(rows.find((r) => r.name === 'Dr Real')?.qualifications).toBe('MD, 20 years');
  });

  it('a doctor writes their own price, within the range, and nobody else’s', async () => {
    await as(REAL, 'update public.profiles set subscription_price_egp = 1500 where id = $1', [REAL]);
    expect((await q<{ p: number }>('select subscription_price_egp p from public.profiles where id = $1', [REAL]))[0].p).toBe(1500);
    await expect(as(REAL, 'update public.profiles set subscription_price_egp = 1 where id = $1', [REAL])).rejects.toThrow();
    await as(ELDER, 'update public.profiles set subscription_price_egp = 50 where id = $1', [REAL]);
    expect((await q<{ p: number }>('select subscription_price_egp p from public.profiles where id = $1', [REAL]))[0].p).toBe(1500);
  });

  it('a real doctor is never added by the family: they still need the code', async () => {
    expect(await subscribe(PRIMARY, REAL)).toBe('code');
    expect(await member(REAL)).toBeUndefined();
    expect(await q('select doctor_price_egp, family_price_egp, status from public.doctor_subscriptions')).toEqual([{ doctor_price_egp: 1000, family_price_egp: 1150, status: 'test' }]);
  });

  it('a doctor can’t make themselves a demo doctor', async () => {
    expect(await subscribe(PRIMARY, SELF_FLAGGED)).toBe('code');
    expect(await member(SELF_FLAGGED)).toBeUndefined();
  });

  it('a demo doctor joins at once, as a doctor: no location, no managing; twice is the same', async () => {
    expect(await subscribe(PRIMARY, DEMO, ELDER)).toBe('added');
    expect(await subscribe(PRIMARY, DEMO, ELDER)).toBe('added');
    expect(await member(DEMO)).toMatchObject({ member_role: 'doctor', status: 'active', can_read_location: false, can_manage_circle: false, can_read_health: true });
    expect((await q('select 1 from public.doctor_subscriptions')).length).toBe(1);
  });

  it('keeps a removed doctor’s old permissions', async () => {
    await q(`insert into public.care_circle_members (circle_id, user_id, member_role, status, can_read_health) values ('${CIRCLE}', '${DEMO}', 'doctor', 'removed', false)`);
    await subscribe(PRIMARY, DEMO);
    expect(await member(DEMO)).toMatchObject({ status: 'active', can_read_health: false });
  });

  it('refuses the elder, a family member, a doctor, a stranger’s elder, a doctor with no price and a hidden one', async () => {
    await expect(subscribe(ELDER, DEMO)).rejects.toThrow(/no_circle/);
    await expect(subscribe(ELDER, DEMO, ELDER)).rejects.toThrow(/no_circle/);
    await expect(subscribe(FAMILY, DEMO)).rejects.toThrow(/no_circle/);
    await expect(subscribe(REAL, DEMO)).rejects.toThrow(/no_circle/);
    await expect(subscribe(PRIMARY, DEMO, FAMILY)).rejects.toThrow(/no_circle/);
    await expect(subscribe(PRIMARY, NO_PRICE)).rejects.toThrow(/doctor_not_available/);
    await expect(subscribe(PRIMARY, HIDDEN)).rejects.toThrow(/doctor_not_available/);
    await expect(subscribe(PRIMARY, PRIMARY)).rejects.toThrow(/doctor_not_available/);
    expect((await q('select 1 from public.doctor_subscriptions')).length).toBe(0);
  });

  it('nobody reads the subscriptions table, and signed-out people can’t call anything', async () => {
    await expect(as(ELDER, 'select * from public.doctor_subscriptions')).rejects.toThrow(/permission denied/);
    const g = await q<{ a: boolean; b: boolean; c: boolean }>(`select has_function_privilege('anon','public.subscribe_to_doctor(uuid,uuid)','execute') a,
      has_function_privilege('anon','public.doctor_directory(text)','execute') b, has_function_privilege('authenticated','public._doctor_family_price(int)','execute') c`);
    expect(g[0]).toEqual({ a: false, b: false, c: false });
  });
});
