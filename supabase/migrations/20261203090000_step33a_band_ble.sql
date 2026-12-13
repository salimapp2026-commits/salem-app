-- step33a — Salem Band connected to the Salem app over Bluetooth (0.9.4, founder 2026-12-03).
-- Safe to apply twice. Needs step28a (emergency push) and step27b (the band vitals index).
--
-- The band talks only to the elder's own phone; the phone calls these two functions with
-- the elder's session. The band is NOT registered in band_devices (no watchdog alerts).
--
-- 1. band_hr_save(p_bpm, p_at) — one heart-rate reading from the band, at most one a
--    minute per elder (vitals_band_dedupe on device_id 'ble:<elder>', kind, minute).
--    source 'band', is_resting false, quality 59: below trend_config.band_quality_min
--    and rafiq_config.min_quality (both 60), so the reading shows in the app but never
--    feeds Rafiq or Trend Watch until the wrist sensor is validated (founder decision 5).
--    SpO2 and skin temperature are never stored. Every vitals trigger already skips
--    source 'band' (no audit row, no vital alert).
--
-- 2. raise_band_alert(p_kind, p_ago_s, p_event_id) — the band's SOS button ('sos') or a
--    fall the elder didn't cancel within 30 s ('fall' → alert kind fall_detected).
--    Critical, so the normal emergency push goes out (tg_health_alert_fanout →
--    _notify_emergency_first), exactly as for the in-app SOS button. A late event is
--    never dropped: p_ago_s (the band's "ago", seconds since the press / fall) is kept
--    as pressed_at and, from one minute on, the push says how late it is. The band
--    resends an event until the phone ACKs it; if this phone already raised the same
--    band event (same id, pressed within 2 minutes of each other, last 24 h) it gets
--    that alert back instead of alarming the family twice. No coordinates in the
--    payload (doctors can read alerts); the phone adds the position with
--    add_sos_location, which already accepts fall_detected.
--
-- 3. _notify_emergency_first — step28a's version with one addition: alerts whose payload
--    source is 'salem_band' say "on the Salem Band" and, when late, "Delayed: pressed
--    12 min ago." Every other alert gets exactly the same push as before.
--
-- 4. refresh_vital_daily_summaries (Trend Watch) — step27b's version with one added line:
--    readings the phone saved over Bluetooth (device_id 'ble:…') are skipped outright, so
--    they never reach Trend Watch whatever band_quality_min is set to. Rafiq skips them in
--    its own code (supabase/functions/_shared/rafiq/vitalRows.ts, rafiq-score must be
--    redeployed); quality 59 stays as a second guard until then.
--
-- Falls: the October job band_escalate_falls() only reads band_events, which needs a
-- registered band (band_events.band_id → band_devices). The Bluetooth path never registers
-- the band and never writes band_events, so a band fall raises exactly one alert: the one
-- from raise_band_alert('fall') after the app's 30-second "Are you OK?".

-- ------------------------------------------------------------------ 1. heart rate
create or replace function public.band_hr_save(p_bpm numeric, p_at timestamptz default now())
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_elder uuid := auth.uid();
  v_min   timestamptz;
  v_n     int;
begin
  if v_elder is null or not exists (select 1 from public.profiles p where p.id = v_elder and p.role = 'elder') then
    raise exception 'band_hr_save: only the elder''s own phone sends band readings' using errcode = '42501';
  end if;
  -- The firmware only sends 40–180 bpm (3 readings in a row that agree); anything else is noise.
  if p_bpm is null or p_bpm < 40 or p_bpm > 180 then
    return false;
  end if;
  if p_at is null or p_at < now() - interval '10 minutes' or p_at > now() + interval '2 minutes' then
    return false;
  end if;
  v_min := date_trunc('minute', least(p_at, now()));

  insert into public.vitals (elder_id, kind, value_numeric, unit, source, device_id, captured_at, created_by, is_resting, quality)
  values (v_elder, 'heart_rate', round(p_bpm), 'bpm', 'band', 'ble:' || v_elder::text, v_min, v_elder, false, 59)
  on conflict (device_id, kind, captured_at) where source = 'band' do nothing;
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$$;

-- ------------------------------------------------------------------ 2. band SOS / fall
create or replace function public.raise_band_alert(p_kind text, p_ago_s integer default 0, p_event_id integer default null)
returns public.health_alerts
language plpgsql security definer
set search_path = public
as $$
declare
  v_elder   uuid := auth.uid();
  v_ago     int  := least(greatest(coalesce(p_ago_s, 0), 0), 7 * 24 * 3600);
  v_pressed timestamptz := now() - make_interval(secs => v_ago);
  v_kind    public.alert_kind;
  v_row     public.health_alerts;
begin
  if v_elder is null or not exists (select 1 from public.profiles p where p.id = v_elder and p.role = 'elder') then
    raise exception 'raise_band_alert: only the elder''s own phone raises band alerts' using errcode = '42501';
  end if;
  if p_kind = 'sos' then
    v_kind := 'sos';
  elsif p_kind = 'fall' then
    v_kind := 'fall_detected';
  else
    raise exception 'raise_band_alert: kind must be sos or fall' using errcode = '22023';
  end if;

  -- Same band event raised already (the app restarted before it could ACK)? Return it.
  if p_event_id is not null then
    select a.* into v_row
      from public.health_alerts a
     where a.elder_id = v_elder
       and a.kind = v_kind
       and a.payload->>'source' = 'salem_band'
       and a.payload->>'band_event_id' = p_event_id::text
       and abs(extract(epoch from ((a.payload->>'pressed_at')::timestamptz - v_pressed))) <= 120
       and a.created_at > now() - interval '24 hours'
     order by a.created_at desc
     limit 1;
    if found then
      return v_row;
    end if;
  end if;

  insert into public.health_alerts (elder_id, kind, severity, payload)
  values (
    v_elder, v_kind, 'critical',
    jsonb_strip_nulls(jsonb_build_object(
      'source', 'salem_band',
      'raised_by', v_elder,
      'pressed_at', v_pressed,
      'late_s', case when v_ago >= 60 then v_ago end,
      'band_event_id', p_event_id
    ))
  )
  returning * into v_row;
  return v_row;
end;
$$;

-- ------------------------------------------------------------------ 3. emergency push text
create or replace function public._notify_emergency_first(p_alert public.health_alerts)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_name   text;
  v_raiser text;
  v_loc    jsonb;
  v_t_en text; v_b_en text; v_t_ar text; v_b_ar text;
  v_by uuid := nullif(p_alert.payload->>'raised_by', '')::uuid;
  v_band boolean := p_alert.payload->>'source' = 'salem_band';
  v_late int := nullif(p_alert.payload->>'late_s', '')::int;
  v_ago_en text; v_ago_ar text;
begin
  select coalesce(nullif(split_part(trim(coalesce(display_name, '')), ' ', 1), ''), 'Your family member')
    into v_name from public.profiles where id = p_alert.elder_id;
  if v_by is not null and v_by <> p_alert.elder_id then
    select coalesce(nullif(split_part(trim(coalesce(display_name, '')), ' ', 1), ''), 'A family member')
      into v_raiser from public.profiles where id = v_by;
  end if;

  if p_alert.kind = 'sos' then
    v_t_en := 'SOS from ' || v_name;
    v_t_ar := 'استغاثة من ' || v_name;
    if v_band then
      v_b_en := v_name || ' pressed the SOS button on the Salem Band. Call them now.';
      v_b_ar := 'تم الضغط على زر الاستغاثة في باند سليم. اتصل الآن.';
    elsif v_raiser is not null then
      v_b_en := v_raiser || ' raised an SOS for ' || v_name || ' in the Salem app. Call them now.';
      v_b_ar := v_raiser || ' أطلق نداء استغاثة لـ' || v_name || ' من تطبيق سليم. اتصل الآن.';
    else
      v_b_en := v_name || ' pressed the SOS button in the Salem app. Call them now.';
      v_b_ar := 'تم الضغط على زر الاستغاثة في تطبيق سليم. اتصل الآن.';
    end if;
  else
    v_t_en := 'Possible fall: ' || v_name;
    v_t_ar := 'احتمال سقوط: ' || v_name;
    if v_band then
      v_b_en := 'The Salem Band detected a possible fall and ' || v_name || ' didn''t answer. Call them now.';
      v_b_ar := 'رصد باند سليم احتمال سقوط ولم يتم الرد. اتصل الآن.';
    else
      v_b_en := 'Salem detected a possible fall. Call them now.';
      v_b_ar := 'رصد سليم احتمال سقوط. اتصل الآن.';
    end if;
  end if;

  -- A band event that reached the phone late (Salem was closed): say how late.
  if v_band and v_late is not null and v_late >= 60 then
    if v_late < 7200 then
      v_ago_en := (v_late / 60) || ' min ago';
      v_ago_ar := 'منذ ' || (v_late / 60) || ' دقيقة';
    else
      v_ago_en := (v_late / 3600) || ' h ago';
      v_ago_ar := 'منذ ' || (v_late / 3600) || ' ساعة';
    end if;
    if p_alert.kind = 'sos' then
      v_b_en := 'Delayed: pressed ' || v_ago_en || '. ' || v_b_en;
      v_b_ar := 'متأخر: ضُغط ' || v_ago_ar || '. ' || v_b_ar;
    else
      v_b_en := 'Delayed: happened ' || v_ago_en || '. ' || v_b_en;
      v_b_ar := 'متأخر: حدث ' || v_ago_ar || '. ' || v_b_ar;
    end if;
  end if;

  v_loc := public._emergency_location(p_alert.id, p_alert.elder_id);

  perform public._post_edge('notify-fanout', jsonb_build_object(
    'elder_id', p_alert.elder_id,
    'severity', 'critical',
    'source_kind', case when p_alert.kind = 'sos' then 'sos' else 'health_alert' end,
    'source_id', p_alert.id,
    'title_ar', v_t_en,
    'body_ar', v_b_en,
    'texts', jsonb_build_object(
      'en', jsonb_build_object('title', v_t_en, 'body', v_b_en),
      'ar', jsonb_build_object('title', v_t_ar, 'body', v_b_ar)),
    'location', v_loc));
end;
$$;

-- ------------------------------------------------------------------ 4. Trend Watch never uses Bluetooth band readings
create or replace function public.refresh_vital_daily_summaries(p_elder uuid, p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tz         text;
  v_band_min   int;
  v_manual_min int;
  v_act_min    int;
  v_night_min  int;
  v_ns         int;
  v_ne         int;
  v_shift      int;
  v_night_len  int;
  v_qmin       int;
  v_keep_days  int;
  v_rows       int;
begin
  select coalesce(nullif(timezone, ''), 'Africa/Cairo') into v_tz from public.profiles where id = p_elder;
  if v_tz is null then return 0; end if;

  select coalesce(max(value) filter (where key = 'min_readings_band'), 6)::int,
         coalesce(max(value) filter (where key = 'min_readings_manual'), 1)::int,
         coalesce(max(value) filter (where key = 'activity_min_blocks'), 60)::int,
         coalesce(max(value) filter (where key = 'night_min_blocks'), 36)::int,
         coalesce(max(value) filter (where key = 'night_start_hour'), 22)::int,
         coalesce(max(value) filter (where key = 'night_end_hour'), 6)::int,
         coalesce(max(value) filter (where key = 'band_quality_min'), 60)::int,
         coalesce(max(value) filter (where key = 'band_raw_retention_days'), 90)::int
    into v_band_min, v_manual_min, v_act_min, v_night_min, v_ns, v_ne, v_qmin, v_keep_days
    from public.trend_config;

  -- Never rebuild a day whose raw band data may already be purged.
  p_from := greatest(p_from, (now() at time zone v_tz)::date - (v_keep_days - 1));
  if p_from > p_to then return 0; end if;

  v_shift     := 24 - v_ns;
  v_night_len := v_ne + v_shift;

  delete from public.vital_daily_summaries
   where elder_id = p_elder and day between p_from and p_to;

  with v as (
    select kind, value_numeric, value_systolic, source, is_resting,
           (captured_at at time zone v_tz) as lt
      from public.vitals
     where elder_id = p_elder
       and captured_at >= ((p_from - 1)::timestamp at time zone v_tz)
       and captured_at <  ((p_to + 2)::timestamp at time zone v_tz)
       and not (source = 'band' and kind in ('heart_rate', 'spo2')
                and coalesce(quality, 0) < v_qmin)
       -- step33a: readings saved by the app over Bluetooth are a beta sensor — never Trend Watch.
       and coalesce(device_id, '') not like 'ble:%'
  ),
  tagged as (
    select 'resting_hr'::text as metric, lt::date as day, value_numeric as x, source
      from v where kind = 'heart_rate' and value_numeric is not null and coalesce(is_resting, true)
    union all
    select 'spo2', lt::date, value_numeric, source
      from v where kind = 'spo2' and value_numeric is not null and coalesce(is_resting, true)
    union all
    select 'skin_temp', lt::date, value_numeric, source
      from v where kind = 'skin_temperature' and value_numeric is not null
    union all
    select 'activity', lt::date, value_numeric, source
      from v where kind = 'steps' and value_numeric is not null
    union all
    select 'night_restlessness', (lt + make_interval(hours => v_shift))::date, value_numeric, source
      from v where kind = 'movement' and value_numeric is not null
       and extract(hour from (lt + make_interval(hours => v_shift))) < v_night_len
    union all
    select 'bp_systolic', lt::date, value_systolic::numeric, source
      from v where kind = 'blood_pressure' and value_systolic is not null
    union all
    select 'glucose', lt::date, value_numeric, source
      from v where kind = 'glucose' and value_numeric is not null
  ),
  agg as (
    select metric, day,
           percentile_cont(0.5) within group (order by x) as med,
           avg(x) as mean, min(x) as mn, max(x) as mx, sum(x) as tot, count(*) as n,
           bool_or(source <> 'manual') as band
      from tagged
     where day between p_from and p_to
     group by metric, day
  )
  insert into public.vital_daily_summaries
    (elder_id, metric, day, value, median, mean, min, max, total, n, from_band, enough)
  select p_elder, metric, day,
         case metric
           when 'resting_hr' then med
           when 'spo2' then med
           when 'activity' then tot
           when 'night_restlessness' then tot
           else mean
         end,
         med, mean, mn, mx, tot, n, band,
         case
           when metric = 'activity' and band then n >= v_act_min
           when metric = 'night_restlessness' then n >= v_night_min
           when band then n >= v_band_min
           else n >= v_manual_min
         end
    from agg;

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

-- ------------------------------------------------------------------ grants
revoke all on function public.band_hr_save(numeric, timestamptz)        from public, anon;
grant execute on function public.band_hr_save(numeric, timestamptz)     to authenticated;
revoke all on function public.raise_band_alert(text, integer, integer)  from public, anon;
grant execute on function public.raise_band_alert(text, integer, integer) to authenticated;
revoke all on function public._notify_emergency_first(public.health_alerts) from public, anon, authenticated;
revoke all on function public.refresh_vital_daily_summaries(uuid, date, date) from public, anon, authenticated;
grant execute on function public.refresh_vital_daily_summaries(uuid, date, date) to service_role;
