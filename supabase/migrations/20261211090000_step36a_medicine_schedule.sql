-- step36a — Medicines as in the Figma "Medication schedule" frame (187:2767, Dec 2026).
-- Safe to apply twice. Needs step32e/f/h and step35c (dispatch_due_reminders with meals). Applied to production 2026-12-11 (Adam said yes).
--
-- What it adds (all per medicine time = per reminders row; the app sets every time of a
-- medicine together):
--   • reminders.notes             "One tablet after breakfast" (≤ 80), set when adding or later
--   • reminders.remind_again      the "Remind me" switch: an unanswered dose is pushed again
--                                 every not_yet_minutes (15), at most max_reminders (3) pushes.
--                                 Before this, a dose was pushed again only after "Not yet" /
--                                 "Later". Default ON, also for existing medicines.
--   • reminders.notify_caretaker  the "Tell my main caregiver" switch: the one missed-dose push
--                                 to the primary caretaker (step32f). Default ON (as today).
--   • add_medicine(..., p_notes)  same as before plus the note (old 4-argument calls still work)
--   • set_medicine_time           change one time: the row keeps its id, doses not yet sent are
--                                 dropped and the next one is made at the new time
--   • set_medicine_settings       the two switches for a medicine's rows
--   • set_medicine_notes          the note for a medicine's rows
--   • medicine_reminder_rules()   the real minutes, so the app never shows a wrong number
-- Permission everywhere: can_manage_medicines (the elder, or the active primary caretaker).

-- ── Columns ─────────────────────────────────────────────────────────────────
alter table public.reminders add column if not exists notes text;
alter table public.reminders add column if not exists remind_again boolean not null default true;
alter table public.reminders add column if not exists notify_caretaker boolean not null default true;
alter table public.reminders drop constraint if exists reminders_notes_len;
alter table public.reminders add constraint reminders_notes_len check (notes is null or length(notes) <= 80);

-- ── add_medicine with a note ────────────────────────────────────────────────
drop function if exists public.add_medicine(uuid, text, text, time without time zone[]);
create or replace function public.add_medicine(
  p_elder_id uuid, p_name text, p_dose text, p_times time without time zone[], p_notes text default null)
returns uuid[]
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_name  text := btrim(coalesce(p_name, ''));
  v_dose  text := nullif(btrim(coalesce(p_dose, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_title text;
  v_times time[];
  v_t     time;
  v_id    uuid;
  v_next  timestamptz;
  v_ids   uuid[] := '{}';
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_elder_id is null or not public.can_manage_medicines(p_elder_id) then
    raise exception 'no permission' using errcode = '42501';
  end if;
  if length(v_name) = 0 or length(v_name) > 80 then
    raise exception 'invalid name' using errcode = '22023';
  end if;
  if v_dose is not null and length(v_dose) > 40 then
    raise exception 'invalid dose' using errcode = '22023';
  end if;
  if v_notes is not null and length(v_notes) > 80 then
    raise exception 'invalid notes' using errcode = '22023';
  end if;
  -- Whole minutes, each time once, at most 6 a day.
  select array_agg(distinct date_trunc('minute', t)::time order by date_trunc('minute', t)::time)
    into v_times
    from unnest(coalesce(p_times, '{}')) t
   where t is not null;
  if v_times is null or cardinality(v_times) = 0 or cardinality(v_times) > 6 then
    raise exception 'invalid times' using errcode = '22023';
  end if;

  v_title := v_name || coalesce(' ' || v_dose, '');
  foreach v_t in array v_times loop
    insert into public.reminders (elder_id, kind, title, local_time, active, created_by, notes)
    values (p_elder_id, 'medication', v_title, v_t, true, auth.uid(), v_notes)
    returning id into v_id;
    v_ids := v_ids || v_id;

    v_next := public._reminder_next_local_time_run(p_elder_id, v_t, now());
    insert into public.reminder_events (reminder_id, elder_id, scheduled_at, status)
    values (v_id, p_elder_id, v_next, 'pending');
  end loop;
  return v_ids;
end;
$$;
revoke all on function public.add_medicine(uuid, text, text, time without time zone[], text) from public, anon;
grant execute on function public.add_medicine(uuid, text, text, time without time zone[], text) to authenticated;

-- ── The rows of one medicine the caller may change ──────────────────────────
create or replace function public._medicine_rows_i_manage(p_reminder_ids uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_ids uuid[];
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select array_agg(r.id) into v_ids
    from public.reminders r
   where r.id = any(coalesce(p_reminder_ids, '{}'))
     and r.kind = 'medication'
     and public.can_manage_medicines(r.elder_id);
  if v_ids is null or cardinality(v_ids) <> cardinality(array(select distinct unnest(p_reminder_ids))) then
    raise exception 'no permission' using errcode = '42501';
  end if;
  return v_ids;
end;
$$;
revoke all on function public._medicine_rows_i_manage(uuid[]) from public, anon, authenticated;

-- ── Change one time ─────────────────────────────────────────────────────────
create or replace function public.set_medicine_time(p_reminder_id uuid, p_time time without time zone)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_r    public.reminders%rowtype;
  v_t    time := date_trunc('minute', p_time)::time;
  v_next timestamptz;
begin
  perform public._medicine_rows_i_manage(array[p_reminder_id]);
  if p_time is null then
    raise exception 'invalid time' using errcode = '22023';
  end if;
  select * into v_r from public.reminders where id = p_reminder_id;
  if not v_r.active then
    raise exception 'stopped' using errcode = '22023';
  end if;
  if v_r.local_time = v_t then
    return;
  end if;
  -- The same medicine already has this time.
  if exists (select 1 from public.reminders o
              where o.elder_id = v_r.elder_id and o.kind = 'medication' and o.active
                and o.title = v_r.title and o.id <> v_r.id and o.local_time = v_t) then
    raise exception 'time taken' using errcode = '23505';
  end if;

  update public.reminders set local_time = v_t where id = p_reminder_id;
  -- Doses at the old time that were never pushed are dropped (nothing was sent, nothing to
  -- answer); a dose already pushed keeps its answer buttons and its own life.
  delete from public.reminder_events
   where reminder_id = p_reminder_id
     and status = 'pending'
     and reminders_sent = 0
     and scheduled_at > now();
  v_next := public._reminder_next_local_time_run(v_r.elder_id, v_t, now());
  if not exists (select 1 from public.reminder_events where reminder_id = p_reminder_id and scheduled_at = v_next) then
    insert into public.reminder_events (reminder_id, elder_id, scheduled_at, status)
    values (p_reminder_id, v_r.elder_id, v_next, 'pending');
  end if;
end;
$$;
revoke all on function public.set_medicine_time(uuid, time without time zone) from public, anon;
grant execute on function public.set_medicine_time(uuid, time without time zone) to authenticated;

-- ── The two switches (null = unchanged) ─────────────────────────────────────
create or replace function public.set_medicine_settings(
  p_reminder_ids uuid[], p_remind_again boolean default null, p_notify_caretaker boolean default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids uuid[] := public._medicine_rows_i_manage(p_reminder_ids);
begin
  update public.reminders
     set remind_again     = coalesce(p_remind_again, remind_again),
         notify_caretaker = coalesce(p_notify_caretaker, notify_caretaker)
   where id = any(v_ids);
end;
$$;
revoke all on function public.set_medicine_settings(uuid[], boolean, boolean) from public, anon;
grant execute on function public.set_medicine_settings(uuid[], boolean, boolean) to authenticated;

-- ── The note ("" clears it) ─────────────────────────────────────────────────
create or replace function public.set_medicine_notes(p_reminder_ids uuid[], p_notes text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids   uuid[] := public._medicine_rows_i_manage(p_reminder_ids);
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if v_notes is not null and length(v_notes) > 80 then
    raise exception 'invalid notes' using errcode = '22023';
  end if;
  update public.reminders set notes = v_notes where id = any(v_ids);
end;
$$;
revoke all on function public.set_medicine_notes(uuid[], text) from public, anon;
grant execute on function public.set_medicine_notes(uuid[], text) to authenticated;

-- ── The real minutes, for the app's wording ─────────────────────────────────
create or replace function public.medicine_reminder_rules()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'again_minutes',  public._reminder_cfg('not_yet_minutes', 15),
    'max_reminders',  public._reminder_cfg('max_reminders', 3),
    'missed_minutes', public._reminder_cfg('missed_after_minutes', 60),
    'notify_on',      coalesce((select (value->>'missed_notify_primary')::boolean
                                  from public.app_config where key = 'reminders'), true));
$$;
revoke all on function public.medicine_reminder_rules() from public, anon;
grant execute on function public.medicine_reminder_rules() to authenticated;

-- ── Dispatch: "Remind me" pushes an unanswered dose again ───────────────────
-- The live step35c body; only the marked lines are new.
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
  v_again int := public._reminder_cfg('not_yet_minutes', 15);   -- step36a
  v_tz    text;
  v_me    text;
  v_time  text;
  v_en    text;
  v_ar    text;
  v_hour  int;
begin
  for v_event in
    select e.id as event_id, e.elder_id, e.scheduled_at, e.status, r.kind, r.title,
           r.remind_again,                                             -- step36a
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
    -- step36a: a medicine with "Remind me" on and pushes left is due again in v_again minutes
    -- unless the elder answers (Taken / Not yet / Later each set their own state).
    update public.reminder_events
       set dispatched_at = now(), reminders_sent = reminders_sent + 1,
           next_reminder_at = case
             when v_event.kind = 'medication' and v_event.remind_again
              and v_event.status = 'pending' and reminders_sent + 1 < v_max
             then now() + make_interval(mins => v_again)
             else next_reminder_at end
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

-- ── Missed: "Tell my main caregiver" off → marked missed, no push ───────────
-- The live step32h body; only the marked line is new.
create or replace function public.expire_stale_reminder_events()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_on    boolean := coalesce((select (value->>'missed_notify_primary')::boolean
                                 from public.app_config where key = 'reminders'), true);
  v_count int := 0;
  v_e     record;
  v_tz    text;
  v_name  text;
  v_time  text;
  v_en    text;
  v_ar    text;
begin
  -- A stopped medicine (reminder turned off) is never reminded (dispatch skips it), so
  -- its open doses are closed as skipped — never "missed", never a push to the family.
  update public.reminder_events e
     set status = 'skipped', next_reminder_at = null
    from public.reminders r
   where r.id = e.reminder_id and not r.active
     and e.status in ('pending', 'snoozed')
     and e.scheduled_at <= now();

  for v_e in
    with upd as (
      update public.reminder_events e
         set status = 'missed',
             missed_notified_at = case
               when v_on and coalesce(e.next_reminder_at, e.scheduled_at) > now() - interval '6 hours'
                and exists (select 1 from public.reminders r where r.id = e.reminder_id and r.kind = 'medication'
                              and r.notify_caretaker)                  -- step36a
               then now() end
       where e.status in ('pending', 'snoozed')
         and coalesce(e.next_reminder_at, e.scheduled_at)
             < now() - make_interval(mins => public._reminder_cfg('missed_after_minutes', 60))
       returning e.id, e.elder_id, e.reminder_id, e.scheduled_at, e.missed_notified_at
    )
    select upd.*, r.title from upd join public.reminders r on r.id = upd.reminder_id
  loop
    v_count := v_count + 1;
    continue when v_e.missed_notified_at is null;

    select coalesce(nullif(p.timezone, ''), 'Africa/Cairo'),
           nullif(split_part(trim(coalesce(p.display_name, '')), ' ', 1), '')
      into v_tz, v_name
      from public.profiles p where p.id = v_e.elder_id;
    if v_tz is null or not exists (select 1 from pg_timezone_names z where z.name = v_tz) then
      v_tz := 'Africa/Cairo';
    end if;
    v_time := to_char(v_e.scheduled_at at time zone v_tz, 'HH24:MI');

    if v_name is null then
      v_en := coalesce(v_e.title, 'A medicine') || ' (' || v_time || ') hasn''t been confirmed as taken. You may want to check in.';
      v_ar := 'دواء ' || coalesce(v_e.title, '') || ' بتاع الساعة ' || v_time || ' لسه ما اتأكدش. ممكن تتصل تطمّن.';
    else
      v_en := v_name || ' hasn''t confirmed taking ' || coalesce(v_e.title, 'a medicine') || ' (' || v_time || '). You may want to check in.';
      v_ar := 'دواء ' || coalesce(v_e.title, '') || ' بتاع الساعة ' || v_time || ' لسه ما اتأكدش عند ' || v_name || '. ممكن تتصل تطمّن.';
    end if;

    begin
      perform public._post_edge('notify-fanout', jsonb_build_object(
        'elder_id', v_e.elder_id,
        'severity', 'info',                -- normal urgency; 'info' routes to primary caretakers only
        'source_kind', 'reminder_missed',
        'source_id', null,
        'title_ar', 'جرعة ما اتأكدتش',
        'body_ar', v_ar,
        'texts', jsonb_build_object(
          'en', jsonb_build_object('title', 'Missed dose', 'body', v_en),
          'ar', jsonb_build_object('title', 'جرعة ما اتأكدتش', 'body', v_ar)),
        'exclude_roles', jsonb_build_array('family', 'doctor'),
        'extra_data', jsonb_build_object('event_id', v_e.id),
        'ttl_seconds', 21600));
    exception when others then
      raise warning 'salem: missed-dose push failed for event %: %', v_e.id, sqlerrm;
    end;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.expire_stale_reminder_events() from public, anon, authenticated;
