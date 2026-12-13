-- step33b — steps from the Salem Band over Bluetooth (0.9.4, founder 2026-12-03). Safe to
-- apply twice. Needs step33a (and step27b's vitals_band_dedupe index).
--
-- The band's VITALS gets "steps" (total since the band started). The elder's phone sends
-- each minute's new steps to band_steps_save; they are stored like band heart rate: source
-- 'band', device_id 'ble:<elder>', one row per elder per minute (a second call in the same
-- minute adds to it). The elder's Activity card sums today's step rows.
-- Trend Watch and Rafiq never use them: step33a skips every 'ble:' reading in both.

create or replace function public.band_steps_save(p_steps integer, p_at timestamptz default now())
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_elder uuid := auth.uid();
  v_min   timestamptz;
begin
  if v_elder is null or not exists (select 1 from public.profiles p where p.id = v_elder and p.role = 'elder') then
    raise exception 'band_steps_save: only the elder''s own phone sends band readings' using errcode = '42501';
  end if;
  -- A minute of brisk walking is ~130 steps; 2000 leaves room for a short gap, nothing more.
  if p_steps is null or p_steps <= 0 or p_steps > 2000 then
    return false;
  end if;
  if p_at is null or p_at < now() - interval '10 minutes' or p_at > now() + interval '2 minutes' then
    return false;
  end if;
  v_min := date_trunc('minute', least(p_at, now()));

  insert into public.vitals (elder_id, kind, value_numeric, unit, source, device_id, captured_at, created_by)
  values (v_elder, 'steps', p_steps, 'steps', 'band', 'ble:' || v_elder::text, v_min, v_elder)
  on conflict (device_id, kind, captured_at) where source = 'band'
  do update set value_numeric = public.vitals.value_numeric + excluded.value_numeric;
  return true;
end;
$$;

revoke all on function public.band_steps_save(integer, timestamptz)    from public, anon;
grant execute on function public.band_steps_save(integer, timestamptz) to authenticated;
