-- step34d — Rafiq chat for caregivers (text only; never doctors).
--
-- A caregiver may ask Rafiq (the model) about an elder's MEDICINES and READINGS only, and
-- only when BOTH said yes: the elder (شغّل on his own consent screen, which now carries the
-- family line → rafiq_chat_enabled + rafiq_family_ack_at) and the caregiver (their own
-- consent screen → rafiq_family_chat_enabled). Otherwise the app keeps the old rule-based
-- Rafiq. The elder's own chat is never used.
--
--   profiles.rafiq_family_ack_at          the elder pressed شغّل on the consent screen WITH the
--                                         family line (Adam, 2026-12-05: elders who said yes
--                                         before it must press شغّل again). Set only by
--                                         set_rafiq_consent(..., p_family_ack => true); cleared
--                                         when the elder turns Rafiq chat off. The Settings
--                                         switches keep it as it is.
--   profiles.rafiq_family_chat_enabled    the caregiver's own consent (default false)
--   set_rafiq_family_consent(on)          family accounts only
--   rafiq_family_llm_status(elder)        { available, enabled } for the CALLER and this elder:
--                                         caller is a family account, an active primary
--                                         caretaker / family member WITH can_read_health
--                                         (_can_read_mood; never doctors, never the elder),
--                                         the elder has Rafiq chat on AND rafiq_family_ack_at,
--                                         the elder is allowed
--                                         (test accounts only, _rafiq_llm_allowed), the
--                                         family chat is switched on in config.
--                                         rafiq-family-chat calls it with the caregiver's JWT.
--   rafiq_family_messages                 one thread per (caregiver, elder). Only its AUTHOR
--                                         reads it, and only while they may still read the
--                                         elder's health. Not the elder, not other caregivers,
--                                         not doctors. Written by the edge function only.
--   app_config rafiq_llm.family           { enabled, history } — the family chat's own switch.
--   Quota: rafiq_take_quota(<caregiver id>) — counted per caregiver, never the elder's.
--
-- Needs step34a + step34c (uses _can_read_mood, _rafiq_llm_allowed). Safe to apply twice.
-- Undo:
--   drop function if exists public.rafiq_family_llm_status(uuid);
--   drop function if exists public.set_rafiq_family_consent(boolean);
--   drop table if exists public.rafiq_family_messages;
--   drop function if exists public.set_rafiq_consent(boolean, boolean, boolean, boolean, boolean);
--   (then re-run section 2's set_rafiq_consent from step34a to restore the 4-argument version)
--   alter table public.profiles drop column if exists rafiq_family_chat_enabled, drop column if exists rafiq_family_consent_at,
--     drop column if exists rafiq_family_ack_at;
--   update public.app_config set value = value - 'family' where key = 'rafiq_llm';

alter table public.profiles add column if not exists rafiq_family_chat_enabled boolean not null default false;
alter table public.profiles add column if not exists rafiq_family_consent_at   timestamptz;
alter table public.profiles add column if not exists rafiq_family_ack_at       timestamptz;

-- The elder's consent, with the family acknowledgement. Same 4 arguments as step34a plus
-- p_family_ack (default false), so the app's existing calls keep working; the old
-- 4-argument version is dropped so there is exactly one.
drop function if exists public.set_rafiq_consent(boolean, boolean, boolean, boolean);
create or replace function public.set_rafiq_consent(p_chat boolean, p_mood boolean, p_images boolean,
                                                    p_voice boolean default false, p_family_ack boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (select 1 from public.profiles p where p.id = v_uid and p.role::text = 'elder') then
    raise exception 'set_rafiq_consent: elders only' using errcode = '42501';
  end if;
  if coalesce(p_chat, false) and not public.rafiq_llm_available() then
    raise exception 'set_rafiq_consent: not_available' using errcode = '42501';
  end if;
  update public.profiles
     set rafiq_chat_enabled          = coalesce(p_chat, false),
         rafiq_voice_enabled         = coalesce(p_voice, false) and coalesce(p_chat, false),
         rafiq_mood_sharing_enabled  = coalesce(p_mood, false) and coalesce(p_chat, false),
         rafiq_image_sharing_enabled = coalesce(p_images, false) and coalesce(p_chat, false),
         rafiq_consent_at            = now(),
         rafiq_family_ack_at         = case when not coalesce(p_chat, false) then null
                                            when coalesce(p_family_ack, false) then now()
                                            else rafiq_family_ack_at end
   where id = v_uid;
end;
$$;

create table if not exists public.rafiq_family_messages (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null references public.profiles(id) on delete cascade,
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  role        text not null check (role in ('caregiver', 'rafiq')),
  text        text not null default '' check (length(text) <= 4000),
  provider    text,                          -- deepseek | glm | canned | fixed
  created_at  timestamptz not null default now()
);
create index if not exists rafiq_family_messages_thread on public.rafiq_family_messages (author_id, elder_id, created_at desc);
alter table public.rafiq_family_messages enable row level security;
drop policy if exists rafiq_family_messages_author_read on public.rafiq_family_messages;
create policy rafiq_family_messages_author_read on public.rafiq_family_messages for select to authenticated
  using (author_id = auth.uid() and public._can_read_mood(elder_id));
drop policy if exists rafiq_family_messages_author_delete on public.rafiq_family_messages;
create policy rafiq_family_messages_author_delete on public.rafiq_family_messages for delete to authenticated
  using (author_id = auth.uid());
revoke all on public.rafiq_family_messages from anon, authenticated;
grant select, delete on public.rafiq_family_messages to authenticated;

create or replace function public.set_rafiq_family_consent(p_on boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (select 1 from public.profiles p where p.id = v_uid and p.role::text = 'family') then
    raise exception 'set_rafiq_family_consent: family only' using errcode = '42501';
  end if;
  update public.profiles
     set rafiq_family_chat_enabled = coalesce(p_on, false),
         rafiq_family_consent_at   = now()
   where id = v_uid;
end;
$$;

create or replace function public.rafiq_family_llm_status(p_elder uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'available', coalesce(
          auth.uid() is not null
      and auth.uid() <> p_elder
      and exists (select 1 from public.profiles me where me.id = auth.uid() and me.role::text = 'family')
      and public._can_read_mood(p_elder)
      and exists (select 1 from public.profiles e where e.id = p_elder and e.role::text = 'elder' and e.rafiq_chat_enabled and e.rafiq_family_ack_at is not null)
      and public._rafiq_llm_allowed(p_elder)
      and (select coalesce((c.value->>'llm_enabled')::boolean, true) and coalesce((c.value->'family'->>'enabled')::boolean, false)
             from public.app_config c where c.key = 'rafiq_llm'),
      false),
    'enabled', coalesce((select me.rafiq_family_chat_enabled from public.profiles me where me.id = auth.uid()), false));
$$;

update public.app_config
   set value = value || jsonb_build_object('family', '{ "enabled": true, "history": 8 }'::jsonb),
       updated_at = now()
 where key = 'rafiq_llm' and not (value ? 'family');

revoke all on function public.set_rafiq_consent(boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_rafiq_consent(boolean, boolean, boolean, boolean, boolean) to authenticated;
revoke all on function public.set_rafiq_family_consent(boolean) from public, anon;
grant execute on function public.set_rafiq_family_consent(boolean) to authenticated;
revoke all on function public.rafiq_family_llm_status(uuid) from public, anon;
grant execute on function public.rafiq_family_llm_status(uuid) to authenticated;

-- Check (read-only):
-- select policyname, qual from pg_policies where tablename = 'rafiq_family_messages';
-- select value->'family' from public.app_config where key = 'rafiq_llm';
