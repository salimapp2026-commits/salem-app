-- step33c — Salem Band skin temperature over Bluetooth (0.9.4, founder 2026-12-03). Safe to
-- apply twice. Needs step33a.
--
-- Wrist SKIN temperature (about 32–35 °C), not body temperature and not validated yet, so
-- the app labels it "Skin temperature · beta". Stored like band heart rate: source 'band',
-- device_id 'ble:<elder>', at most one reading per elder per minute. Trend Watch and Rafiq
-- never use it: step33a skips every 'ble:' reading in both.

create or replace function public.band_skin_save(p_celsius numeric, p_at timestamptz default now())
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
    raise exception 'band_skin_save: only the elder''s own phone sends band readings' using errcode = '42501';
  end if;
  -- Skin on the wrist: below 25 °C the sensor is off the skin, above 42 °C it's an error.
  if p_celsius is null or p_celsius < 25 or p_celsius > 42 then
    return false;
  end if;
  if p_at is null or p_at < now() - interval '10 minutes' or p_at > now() + interval '2 minutes' then
    return false;
  end if;
  v_min := date_trunc('minute', least(p_at, now()));

  insert into public.vitals (elder_id, kind, value_numeric, unit, source, device_id, captured_at, created_by)
  values (v_elder, 'skin_temperature', round(p_celsius, 1), '°C', 'band', 'ble:' || v_elder::text, v_min, v_elder)
  on conflict (device_id, kind, captured_at) where source = 'band' do nothing;
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$$;

revoke all on function public.band_skin_save(numeric, timestamptz)    from public, anon;
grant execute on function public.band_skin_save(numeric, timestamptz) to authenticated;
