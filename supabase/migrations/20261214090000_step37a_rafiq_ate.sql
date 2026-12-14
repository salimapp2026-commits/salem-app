-- step37a: "did he eat?" in the caregiver's Rafiq chat (founder, 2026-12-14). Safe to apply twice.
-- Needs step34a (rafiq_messages), step34e/35a/35c (rafiq_actions) and _can_read_mood.
--
-- When the elder tells Rafiq they ate, Rafiq asks ONCE: "if your family asks me whether you ate,
-- may I tell them?". Only after that Yes is the fact kept here (which meal, what, when: never the
-- elder's message), and family members who may see the elder's health can ask Rafiq about it.
-- Doctors can't. Deleting the Rafiq chat message deletes its fact; turning it off deletes them all.
--
--   profiles.rafiq_meals_sharing   null = not asked yet, true = may tell, false = said no
--   rafiq_ate                      the facts (server only: no policies, no grants)
--   set_rafiq_meals_sharing(bool)  the elder's own yes / no
--   rafiq_family_ate(elder)        what a family member may read (last 7 days)
--   rafiq_actions                  + kind 'share_meals' (the question's Yes button)
--
-- Rollback:
--   drop function if exists public.rafiq_family_ate(uuid);
--   drop function if exists public.set_rafiq_meals_sharing(boolean);
--   drop table if exists public.rafiq_ate;
--   alter table public.profiles drop column if exists rafiq_meals_sharing;
--   delete from public.rafiq_actions where kind = 'share_meals'; then re-add step35c's kind list.

alter table public.profiles add column if not exists rafiq_meals_sharing boolean;

create table if not exists public.rafiq_ate (
  id          uuid primary key default gen_random_uuid(),
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  message_id  uuid not null references public.rafiq_messages(id) on delete cascade,
  day         date not null,                       -- the day they ate (Cairo)
  slot        text check (slot in ('breakfast', 'lunch', 'dinner', 'snack')),
  ate         boolean not null,                    -- false = "I haven't eaten yet"
  food        text check (length(food) <= 60),
  said_at     timestamptz not null default now()
);
create index if not exists rafiq_ate_elder_day on public.rafiq_ate (elder_id, day desc);
alter table public.rafiq_ate enable row level security;   -- no policies: server only
revoke all on public.rafiq_ate from public, anon, authenticated;

alter table public.rafiq_actions drop constraint if exists rafiq_actions_kind_check;
alter table public.rafiq_actions add constraint rafiq_actions_kind_check
  check (kind in ('add_medicine', 'message_member', 'message_elder', 'add_condition', 'add_meals', 'share_meals'));

create or replace function public.set_rafiq_meals_sharing(p_on boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or p_on is null
     or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role::text = 'elder') then
    raise exception 'set_rafiq_meals_sharing: elders only' using errcode = '42501';
  end if;
  update public.profiles set rafiq_meals_sharing = p_on where id = auth.uid();
  if not p_on then delete from public.rafiq_ate where elder_id = auth.uid(); end if;
end;
$$;
revoke all on function public.set_rafiq_meals_sharing(boolean) from public, anon;
grant execute on function public.set_rafiq_meals_sharing(boolean) to authenticated;

create or replace function public.rafiq_family_ate(p_elder uuid)
returns jsonb
language plpgsql stable
security definer
set search_path to 'public'
as $$
declare
  v_on boolean;
begin
  if auth.uid() is null or not public._can_read_mood(p_elder) then
    raise exception 'rafiq_family_ate: not allowed' using errcode = '42501';
  end if;
  select coalesce(p.rafiq_chat_enabled and p.rafiq_meals_sharing, false) into v_on from public.profiles p where p.id = p_elder;
  if not coalesce(v_on, false) then return jsonb_build_object('shared', false); end if;
  return jsonb_build_object('shared', true, 'meals', coalesce((
    select jsonb_agg(jsonb_build_object('day', a.day, 'slot', a.slot, 'ate', a.ate, 'food', a.food, 'said_at', a.said_at) order by a.said_at)
      from public.rafiq_ate a
     where a.elder_id = p_elder and a.day > (now() at time zone 'Africa/Cairo')::date - 7), '[]'::jsonb));
end;
$$;
revoke all on function public.rafiq_family_ate(uuid) from public, anon;
grant execute on function public.rafiq_family_ate(uuid) to authenticated;

-- Check:
--   select pg_get_constraintdef(oid) from pg_constraint where conname = 'rafiq_actions_kind_check';
--   select proname from pg_proc where proname in ('set_rafiq_meals_sharing', 'rafiq_family_ate');
