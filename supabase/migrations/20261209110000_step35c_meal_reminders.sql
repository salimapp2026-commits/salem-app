-- step35c: the meals of a Rafiq food plan as reminders (founder, 2026-12-09). Safe to apply twice.
-- Needs step32e/step32o (reminders to the elder) and step35a (rafiq_actions add_condition).
--
-- After a plan (a day, a week or a month) Rafiq asks "put these meals as reminders?" with a
-- Yes button. On Yes, add_meal_reminders makes ONE reminder per meal per day (kind 'meal',
-- next_run_at = that day at 09:00 / 14:00 / 20:00 in the elder's time zone, local_time NULL:
-- never a daily repeat, and set_my_timezone leaves them alone). A new plan's meals replace
-- the old ones. The push says "Time for lunch: <meal>" with ONE button, "Ask Rafiq for the
-- recipe", which opens the Rafiq chat and asks for that meal's recipe.
--
--   rafiq_actions           + kind 'add_meals'
--   add_meal_reminders      the elder or the primary caretaker (can_manage_medicines)
--   dispatch_due_reminders  live body (step32o, checked byte for byte 2026-12-09) + a meal branch
--
-- Medicine counts are untouched: the elder home, adherence, Rafiq's medicine list and the
-- missed-dose push all filter kind = 'medication'.
--
-- Rollback:
--   update public.reminders set active = false where kind = 'meal';
--   drop function if exists public.add_meal_reminders(uuid, jsonb);
--   re-apply step32o's dispatch_due_reminders; re-add step35a's rafiq_actions kind list.

-- ── 1. The Yes ──────────────────────────────────────────────────────────────
alter table public.rafiq_actions drop constraint if exists rafiq_actions_kind_check;
alter table public.rafiq_actions add constraint rafiq_actions_kind_check
  check (kind in ('add_medicine', 'message_member', 'message_elder', 'add_condition', 'add_meals'));

-- ── 2. Meals → reminders ─────────────────────────────────────────────────────
-- p_meals: [{"date": "2026-12-10", "slot": "breakfast" | "lunch" | "dinner", "title": "<meal>"}]
create or replace function public.add_meal_reminders(p_elder uuid, p_meals jsonb)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_tz    text;
  v_m     jsonb;
  v_slot  text;
  v_time  time;
  v_title text;
  v_at    timestamptz;
  v_id    uuid;
  v_n     int := 0;
begin
  if auth.uid() is null or p_elder is null or not public.can_manage_medicines(p_elder) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_meals) <> 'array' or jsonb_array_length(p_meals) = 0 or jsonb_array_length(p_meals) > 120 then
    raise exception 'invalid meals' using errcode = '22023';
  end if;
  select coalesce(nullif(p.timezone, ''), 'Africa/Cairo') into v_tz from public.profiles p where p.id = p_elder;
  if v_tz is null or not exists (select 1 from pg_timezone_names z where z.name = v_tz) then v_tz := 'Africa/Cairo'; end if;

  -- A new plan replaces the old meals (their open events close as skipped: expire_stale_reminder_events).
  update public.reminders set active = false where elder_id = p_elder and kind = 'meal' and active;

  for v_m in select * from jsonb_array_elements(p_meals) loop
    v_slot  := v_m->>'slot';
    v_title := left(btrim(coalesce(v_m->>'title', '')), 100);
    v_time  := case v_slot when 'breakfast' then time '09:00' when 'lunch' then time '14:00' when 'dinner' then time '20:00' end;
    if v_time is null or v_title = '' or coalesce(v_m->>'date', '') !~ '^\d{4}-\d{2}-\d{2}$' then continue; end if;
    v_at := (((v_m->>'date')::date + v_time)::timestamp at time zone v_tz);
    if v_at <= now() or v_at > now() + interval '40 days' then continue; end if;
    insert into public.reminders (elder_id, kind, title, local_time, next_run_at, active, created_by)
    values (p_elder, 'meal', v_title, null, v_at, true, auth.uid())
    returning id into v_id;
    -- the next day and a half now; later ones come from materialize_reminder_events (every 15 min)
    if v_at <= now() + interval '36 hours' then
      insert into public.reminder_events (reminder_id, elder_id, scheduled_at, status) values (v_id, p_elder, v_at, 'pending');
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.add_meal_reminders(uuid, jsonb) from public, anon;
grant execute on function public.add_meal_reminders(uuid, jsonb) to authenticated;

-- ── 3. The push ─────────────────────────────────────────────────────────────
create or replace function public.dispatch_due_reminders(p_max integer default 100)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_event record;
  v_count int := 0;
  v_max   int := public._reminder_cfg('max_reminders', 3);
  v_tz    text;
  v_me    text;
  v_time  text;
  v_en    text;
  v_ar    text;
  v_hour  int;
begin
  for v_event in
    select e.id as event_id, e.elder_id, e.scheduled_at, r.kind, r.title,
           coalesce(e.next_reminder_at, e.scheduled_at) as due_at
    from public.reminder_events e
    join public.reminders r on r.id = e.reminder_id
    where e.status in ('pending', 'snoozed')
      and r.active = true
      and coalesce(e.next_reminder_at, e.scheduled_at) <= now()
      and coalesce(e.next_reminder_at, e.scheduled_at) > now() - interval '30 minutes'
      and (e.dispatched_at is null or e.dispatched_at < coalesce(e.next_reminder_at, e.scheduled_at))
      and e.reminders_sent < v_max
    order by e.scheduled_at asc
    limit greatest(1, least(coalesce(p_max, 100), 500))
    for update of e skip locked
  loop
    -- Marked first, in this transaction: the next minute's run cannot send it again.
    update public.reminder_events
       set dispatched_at = now(), reminders_sent = reminders_sent + 1
     where id = v_event.event_id;

    select coalesce(nullif(p.timezone, ''), 'Africa/Cairo'),
           nullif(split_part(trim(coalesce(p.display_name, '')), ' ', 1), '')
      into v_tz, v_me
      from public.profiles p where p.id = v_event.elder_id;
    if not exists (select 1 from pg_timezone_names z where z.name = v_tz) then v_tz := 'Africa/Cairo'; end if;
    v_time := to_char(v_event.scheduled_at at time zone v_tz, 'HH24:MI');

    -- step35c: a meal from a Rafiq food plan, with "Ask Rafiq for the recipe".
    if v_event.kind = 'meal' then
      v_hour := extract(hour from v_event.scheduled_at at time zone v_tz)::int;
      v_en := case when v_hour < 11 then 'Time for breakfast: ' when v_hour < 17 then 'Time for lunch: ' else 'Time for dinner: ' end || coalesce(v_event.title, '') || ' 🍽️';
      v_ar := case when v_hour < 11 then 'ميعاد الفطار: ' when v_hour < 17 then 'ميعاد الغدا: ' else 'ميعاد العشا: ' end || coalesce(v_event.title, '') || ' 🍽️';
      begin
        perform public._post_edge('notify-fanout', jsonb_build_object(
          'elder_id', v_event.elder_id,
          'recipients', 'elder',
          'severity', 'info',
          'source_kind', 'reminder',
          'source_id', null,
          'title_ar', 'رفيق · الأكل',
          'body_ar', v_ar,
          'texts', jsonb_build_object(
            'en', jsonb_build_object('title', 'Rafiq · Meal', 'body', v_en),
            'ar', jsonb_build_object('title', 'رفيق · الأكل', 'body', v_ar)),
          'buttons', jsonb_build_array(
            jsonb_build_object('id', 'recipe', 'en', 'Ask Rafiq for the recipe', 'ar', 'اسأل رفيق عن الطريقة')),
          'extra_data', jsonb_build_object('event_id', v_event.event_id, 'kind', 'meal', 'meal', left(coalesce(v_event.title, ''), 100)),
          'ttl_seconds', 3600));
      exception when others then
        raise warning 'salem: meal reminder push failed for event %: %', v_event.event_id, sqlerrm;
      end;
      v_count := v_count + 1;
      continue;
    end if;

    if v_event.kind = 'medication' then
      v_en := public._rafiq_fill(coalesce(public._rafiq_pick('reminder_dose', 'en'), 'Time for your {med} ({time}).'), v_me, v_event.title, v_time);
      v_ar := public._rafiq_fill(coalesce(public._rafiq_pick('reminder_dose', 'ar'), 'ميعاد {med} (الساعة {time}).'), v_me, v_event.title, v_time);
    else
      v_en := coalesce(v_event.title, 'Reminder') || ' (' || v_time || ')';
      v_ar := coalesce(v_event.title, 'تذكير') || ' (' || v_time || ')';
    end if;

    begin
      perform public._post_edge('notify-fanout', jsonb_build_object(
        'elder_id', v_event.elder_id,
        'recipients', 'elder',
        'severity', 'info',
        'source_kind', 'reminder',
        'source_id', null,
        'title_ar', 'رفيق · الدواء',
        'body_ar', v_ar,
        'texts', jsonb_build_object(
          'en', jsonb_build_object('title', 'Rafiq · Medicine', 'body', v_en),
          'ar', jsonb_build_object('title', 'رفيق · الدواء', 'body', v_ar)),
        'buttons', case when v_event.kind = 'medication' then jsonb_build_array(
          jsonb_build_object('id', 'taken',   'en', 'Taken',   'ar', 'أخذته'),
          jsonb_build_object('id', 'not_yet', 'en', 'Not yet', 'ar', 'لسه'),
          jsonb_build_object('id', 'later',   'en', 'Later',   'ar', 'بعدين')) else null end,
        'extra_data', jsonb_build_object('event_id', v_event.event_id),
        'ttl_seconds', 3600));
    exception when others then
      raise warning 'salem: reminder push failed for event %: %', v_event.event_id, sqlerrm;
    end;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.dispatch_due_reminders(integer) from public, anon, authenticated;

-- Check:
--   select pg_get_constraintdef(oid) from pg_constraint where conname = 'rafiq_actions_kind_check';
--   select proname from pg_proc where proname in ('add_meal_reminders', 'dispatch_due_reminders');
