-- step38a — A doctor's monthly subscription (Adam, 14 Dec 2026).
-- Safe to apply twice.
--
-- Every doctor is added to a care circle through a paid subscription. The doctor sets the
-- price himself, by his degree and career; the family sees it with Salem's 15 % on top
-- (BUSINESS_PLAN: doctor 1,000 → app 1,150; the doctor always gets his full price).
-- No payment provider is connected yet, so a subscription made now is a 'test' one: nothing
-- is charged. The Paymob step will create 'active' ones.
--
--   • profiles.subscription_price_egp   the doctor's own monthly price, 50–20,000 (null = not set)
--   • profiles.qualifications           degree and experience, the doctor writes it (≤ 200)
--   • doctor_directory(p_query)         + qualifications, price_egp (what the family pays)
--   • doctor_subscriptions              who subscribed to whom, and the price at that moment.
--                                       Server only: no policy, no grant.
--   • subscribe_to_doctor(doctor, elder)
--       the elder, or the circle's primary caretaker, after the payment page. A real doctor
--       still joins only by typing the one-time code ('code'); being listed gives nobody access.
--       Salem's demo doctors (raw_app_meta_data.demo, which only the server can write, and no
--       password, so nobody can sign in as them) join at once ('added').
--       Only ever adds: a member who is already there keeps their role and permissions.

alter table public.profiles add column if not exists subscription_price_egp int;
alter table public.profiles add column if not exists qualifications text;
alter table public.profiles drop constraint if exists profiles_subscription_price_range;
alter table public.profiles add constraint profiles_subscription_price_range
  check (subscription_price_egp is null or subscription_price_egp between 50 and 20000);
alter table public.profiles drop constraint if exists profiles_qualifications_len;
alter table public.profiles add constraint profiles_qualifications_len
  check (qualifications is null or char_length(qualifications) <= 200);
grant update (subscription_price_egp, qualifications) on public.profiles to authenticated;

create table if not exists public.doctor_subscriptions (
  id               uuid primary key default gen_random_uuid(),
  circle_id        uuid not null references public.care_circles(id) on delete cascade,
  doctor_id        uuid not null references public.profiles(id) on delete cascade,
  subscribed_by    uuid references public.profiles(id) on delete set null,
  doctor_price_egp int not null,
  family_price_egp int not null,
  status           text not null default 'test' check (status in ('test', 'active', 'cancelled')),
  created_at       timestamptz not null default now(),
  unique (circle_id, doctor_id)
);
alter table public.doctor_subscriptions enable row level security;
revoke all on table public.doctor_subscriptions from public, anon, authenticated;

create or replace function public._doctor_family_price(p_price int)
returns int language sql immutable set search_path = public, pg_temp
as $$ select round(p_price * 1.15)::int $$;
revoke all on function public._doctor_family_price(int) from public, anon, authenticated;

drop function if exists public.doctor_directory(text);
create function public.doctor_directory(p_query text default null)
returns table (id uuid, name text, specialty text, clinic_address text, in_my_circle boolean, messaged boolean,
               qualifications text, price_egp int)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with q as (
    -- The search words as a plain-text pattern (% and _ typed by the person match literally).
    select nullif(replace(replace(replace(trim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_'), '') as s
  )
  select p.id,
         p.display_name,
         p.specialty,
         p.clinic_address,
         exists (
           select 1
             from public.care_circle_members d
             join public.care_circles c on c.id = d.circle_id
            where d.user_id = p.id and d.member_role = 'doctor' and d.status = 'active'
              and (c.elder_id = auth.uid()
                   or exists (select 1 from public.care_circle_members me
                               where me.circle_id = c.id and me.user_id = auth.uid() and me.status = 'active'))
         ),
         exists (
           select 1
             from public.conversation_participants a
             join public.conversation_participants b on b.conversation_id = a.conversation_id
            where a.user_id = auth.uid() and b.user_id = p.id
         ),
         p.qualifications,
         public._doctor_family_price(p.subscription_price_egp)
    from public.profiles p, q
   where auth.uid() is not null
     and p.role::text = 'doctor'
     and p.directory_listed
     and (q.s is null
          or p.display_name ilike '%' || q.s || '%'
          or p.specialty ilike '%' || q.s || '%'
          or p.clinic_address ilike '%' || q.s || '%')
   order by p.display_name nulls last, p.id
   limit 200;
$$;
revoke all on function public.doctor_directory(text) from public, anon;
grant execute on function public.doctor_directory(text) to authenticated;

create or replace function public.subscribe_to_doctor(p_doctor_id uuid, p_elder_id uuid default null)
returns text
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_circle uuid;
  v_price  int;
  v_demo   boolean;
begin
  if v_uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select c.id into v_circle from public.care_circles c
   where c.elder_id = v_uid and (p_elder_id is null or p_elder_id = v_uid);
  if v_circle is null then
    select c.id into v_circle
      from public.care_circle_members m
      join public.care_circles c on c.id = m.circle_id
     where m.user_id = v_uid and m.status = 'active'
       and m.member_role = 'primary_caretaker' and m.can_manage_circle
       and (p_elder_id is null or c.elder_id = p_elder_id)
     order by m.created_at
     limit 1;
  end if;
  if v_circle is null then
    raise exception 'no_circle' using errcode = '42501';
  end if;

  select p.subscription_price_egp, coalesce((u.raw_app_meta_data ->> 'demo')::boolean, false)
    into v_price, v_demo
    from public.profiles p join auth.users u on u.id = p.id
   where p.id = p_doctor_id and p.role::text = 'doctor' and p.directory_listed;
  if v_price is null then
    raise exception 'doctor_not_available' using errcode = '22023';
  end if;

  insert into public.doctor_subscriptions as s (circle_id, doctor_id, subscribed_by, doctor_price_egp, family_price_egp)
  values (v_circle, p_doctor_id, v_uid, v_price, public._doctor_family_price(v_price))
  on conflict (circle_id, doctor_id) do update
     set subscribed_by = excluded.subscribed_by, doctor_price_egp = excluded.doctor_price_egp,
         family_price_egp = excluded.family_price_egp, status = 'test', created_at = now()
   where s.status <> 'active';

  if not v_demo then
    return 'code';
  end if;
  insert into public.care_circle_members
    (circle_id, user_id, member_role, can_read_health, can_read_location, can_chat, can_call, can_manage_circle, status, invited_by)
  values (v_circle, p_doctor_id, 'doctor', true, false, true, true, false, 'active', v_uid)
  on conflict (circle_id, user_id) do update set status = 'active';
  return 'added';
end;
$$;
revoke all on function public.subscribe_to_doctor(uuid, uuid) from public, anon;
grant execute on function public.subscribe_to_doctor(uuid, uuid) to authenticated;
