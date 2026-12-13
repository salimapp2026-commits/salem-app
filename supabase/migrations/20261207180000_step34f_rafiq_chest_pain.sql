-- step34f: Rafiq chat — chest pain / can't breathe raises an urgent alert (eval 2026-12-07).
-- "I have chest pain and I cannot breathe" reached the model, which said to call 123, but no
-- alert was raised, so the family got no push. rafiq-chat now detects it before any model
-- call (isChestEmergency) and calls raise_rafiq_urgent('chest_pain'); this adds that reason.
-- Same function otherwise: elders only, one per reason per 30 minutes, no_fanout + its own
-- critical push to the circle (not doctors), with the emergency location.
create or replace function public.raise_rafiq_urgent(p_reason text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_uid  uuid := auth.uid();
  v_row  public.health_alerts;
  v_id   uuid;
  v_name text;
  v_loc  jsonb;
  v_en   text;
  v_ar   text;
begin
  if v_uid is null or not exists (select 1 from public.care_circles where elder_id = v_uid) then
    raise exception 'raise_rafiq_urgent: elders only' using errcode = '42501';
  end if;
  if p_reason not in ('pain_after_fall', 'injury_photo', 'chest_pain') then
    raise exception 'raise_rafiq_urgent: unknown reason' using errcode = '22023';
  end if;

  select a.id into v_id
    from public.health_alerts a
   where a.elder_id = v_uid and a.kind = 'rafiq'
     and a.payload->>'source' = 'rafiq_chat' and a.payload->>'reason' = p_reason
     and a.created_at > now() - interval '30 minutes'
   order by a.created_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.health_alerts (elder_id, kind, severity, payload)
  values (v_uid, 'rafiq', 'critical',
          jsonb_build_object('source', 'rafiq_chat', 'reason', p_reason, 'no_fanout', true, 'raised_by', v_uid))
  returning * into v_row;

  begin
    select coalesce(nullif(split_part(trim(coalesce(display_name, '')), ' ', 1), ''), 'Your family member')
      into v_name from public.profiles where id = v_uid;
    if p_reason = 'pain_after_fall' then
      v_en := v_name || ' told Rafiq they are in pain after a fall. They need a medical check today. Please call them now.';
      v_ar := v_name || ' قال لرفيق إنه تعبان بعد ما وقع. محتاج كشف النهارده. من فضلك اتصل بيه دلوقتي.';
    elsif p_reason = 'chest_pain' then
      v_en := v_name || ' told Rafiq they have chest pain or can''t breathe. Please call them now. If they don''t answer or it sounds serious, call an ambulance (123).';
      v_ar := v_name || ' قال لرفيق إن عنده وجع في صدره أو مش قادر ياخد نفسه. من فضلك اتصل بيه دلوقتي، ولو مردش أو الموضوع باين خطير اطلب الإسعاف ١٢٣.';
    else
      v_en := v_name || ' sent Rafiq a photo that may show an injury. Please call them now.';
      v_ar := v_name || ' بعت لرفيق صورة ممكن يكون فيها إصابة. من فضلك اتصل بيه دلوقتي.';
    end if;
    v_loc := public._emergency_location(v_row.id, v_uid);
    perform public._post_edge('notify-fanout', jsonb_build_object(
      'elder_id', v_uid,
      'severity', 'critical',
      'source_kind', 'sos',
      'source_id', v_row.id,
      'exclude_roles', jsonb_build_array('doctor'),
      'title_ar', v_name || ' may need you now',
      'body_ar', v_en,
      'texts', jsonb_build_object(
        'en', jsonb_build_object('title', v_name || ' may need you now', 'body', v_en),
        'ar', jsonb_build_object('title', v_name || ' محتاجك دلوقتي', 'body', v_ar)),
      'location', v_loc));
  exception when others then
    raise warning 'salem: rafiq urgent push failed for alert %: %', v_row.id, sqlerrm;
  end;
  return v_row.id;
end;
$function$;
