-- step34c — Rafiq chat Phase C: proactive messages + the gentle mood concern.
--
--   rafiq_proactive                  one row per proactive message / concern sent. Its
--                                    unique (elder_id, kind, ref) makes every send happen
--                                    once (a plan follows up once, an ML result checks in
--                                    once, one plain check-in a day, one concern a day).
--                                    Service role only: no one reads it from the app.
--   _rafiq_llm_allowed(elder)        the same test-only access rule as rafiq_llm_available(),
--                                    for a given elder (the job has no auth.uid()).
--   rafiq_proactive_candidates()     elders with Rafiq chat on AND allowed. Service role only.
--   app_config rafiq_llm.proactive   the job's settings; enabled = FALSE until Adam says yes
--                                    (a forced run for ONE test elder works while it is off).
--   cron salem_rafiq_checkin         every 30 minutes → rafiq-checkin { mode: 'tick' }.
--
-- Deploy rafiq-checkin BEFORE applying (the first tick calls it). Safe to apply twice.
-- Undo:
--   select cron.unschedule(jobid) from cron.job where jobname = 'salem_rafiq_checkin';
--   drop function if exists public.rafiq_proactive_candidates(uuid);
--   drop function if exists public._rafiq_llm_allowed(uuid);
--   drop table if exists public.rafiq_proactive;
--   update public.app_config set value = value - 'proactive' where key = 'rafiq_llm';

create table if not exists public.rafiq_proactive (
  id          uuid primary key default gen_random_uuid(),
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('followup', 'checkin', 'ml_checkin', 'concern')),
  ref         text not null,
  cairo_day   date not null,
  message_id  uuid references public.rafiq_messages(id) on delete set null,
  sent_at     timestamptz not null default now(),
  unique (elder_id, kind, ref)
);
create index if not exists rafiq_proactive_elder_day on public.rafiq_proactive (elder_id, cairo_day);
alter table public.rafiq_proactive enable row level security;
revoke all on public.rafiq_proactive from anon, authenticated;

create or replace function public._rafiq_llm_allowed(p_elder uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((
    select case
             when not exists (select 1 from public.profiles p where p.id = p_elder and p.role = 'elder') then false
             when coalesce(c.value->'access'->>'mode', 'test_only') = 'all' then true
             else p_elder::text in (select jsonb_array_elements_text(coalesce(c.value->'access'->'user_ids', '[]'::jsonb)))
                  or coalesce((select u.email from auth.users u where u.id = p_elder), '')
                     like '%' || coalesce(nullif(c.value->'access'->>'email_suffix', ''), '@salem.test')
           end
      from public.app_config c where c.key = 'rafiq_llm'), false);
$$;
revoke all on function public._rafiq_llm_allowed(uuid) from public, anon, authenticated;
grant execute on function public._rafiq_llm_allowed(uuid) to service_role;

create or replace function public.rafiq_proactive_candidates(p_elder uuid default null)
returns table (elder_id uuid, display_name text, gender text, preferred_locale text, mood_sharing boolean)
language sql stable security definer
set search_path = public
as $$
  select p.id, p.display_name, p.gender::text, p.preferred_locale::text, p.rafiq_mood_sharing_enabled
    from public.profiles p
   where p.role = 'elder' and p.rafiq_chat_enabled
     and (p_elder is null or p.id = p_elder)
     and public._rafiq_llm_allowed(p.id);
$$;
revoke all on function public.rafiq_proactive_candidates(uuid) from public, anon, authenticated;
grant execute on function public.rafiq_proactive_candidates(uuid) to service_role;

update public.app_config
   set value = value || jsonb_build_object('proactive', '{
     "enabled": false,
     "max_per_day": 3,
     "min_gap_hours": 2,
     "quiet_start": "22:00",
     "quiet_end": "08:00",
     "idle_hours": 6,
     "followup_after_hours": 1,
     "followup_max_age_hours": 24,
     "ml_min_level": "watch",
     "ml_max_age_hours": 36,
     "concern_hour": 19,
     "concern_window_days": 7,
     "concern_low_days": 4,
     "concern_low_days_with_ml": 3,
     "concern_mood_max": -0.5,
     "concern_repeat_days": 14
   }'::jsonb),
       updated_at = now()
 where key = 'rafiq_llm' and not (value ? 'proactive');

select cron.unschedule(jobid) from cron.job where jobname = 'salem_rafiq_checkin';
select cron.schedule('salem_rafiq_checkin', '*/30 * * * *', $$ select public._post_edge('rafiq-checkin', '{"mode":"tick"}'::jsonb); $$);
