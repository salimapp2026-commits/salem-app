-- step38b: only the caregiver pays. The elder can no longer subscribe to a doctor; only the
-- elder's primary caretaker can (Adam, 2026-12-14). Nothing else changes from step38a.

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

  select c.id into v_circle
    from public.care_circle_members m
    join public.care_circles c on c.id = m.circle_id
   where m.user_id = v_uid and m.status = 'active'
     and m.member_role = 'primary_caretaker' and m.can_manage_circle
     and (p_elder_id is null or c.elder_id = p_elder_id)
   order by m.created_at
   limit 1;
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
