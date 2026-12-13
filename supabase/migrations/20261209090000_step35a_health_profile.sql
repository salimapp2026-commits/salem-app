-- step35a: the elder's health history (founder, 2026-12-08, before Fanni Mobtaker).
-- Filled at sign-up (elder), edited later in Settings by the elder or their primary
-- caretaker, or through Rafiq ("add this diagnosis to my history?" → Yes). Rafiq uses it
-- for food advice and a simple diet plan (weight + height asked first).
--
--   elder_health_profiles   one row per elder. conditions = keys from a FIXED list (the app
--                           and Rafiq show the words); other_conditions / allergies = short
--                           free text. Read: the elder, or anyone with has_perm(elder,'health').
--                           Write: only set_health_profile / add_health_condition, which check
--                           can_manage_medicines (the elder or the active primary caretaker).
--   rafiq_medical_files     + kind 'document' (a prescription, a doctor's letter or report
--                           Rafiq read when the person sent it).
--   rafiq_actions           + kind 'add_condition' (the Yes before a diagnosis read from a
--                           paper is added to the history).
--
-- Rollback:
--   drop function if exists public.add_health_condition(uuid, text);
--   drop function if exists public.set_health_profile(uuid, text[], text, text, numeric, numeric, boolean);
--   drop table if exists public.elder_health_profiles;
--   (kind checks: re-add the step34a / step34e lists)

-- ── 1. The history ────────────────────────────────────────────────────────────
create table if not exists public.elder_health_profiles (
  elder_id          uuid primary key references public.profiles(id) on delete cascade,
  conditions        text[] not null default '{}' check (
                      conditions <@ array['diabetes', 'high_bp', 'heart', 'cholesterol', 'kidney', 'liver', 'thyroid',
                                          'anemia', 'osteoporosis', 'arthritis', 'gout', 'lungs', 'stroke']::text[]),
  other_conditions  text not null default '' check (length(other_conditions) <= 300),
  allergies         text not null default '' check (length(allergies) <= 300),
  weight_kg         numeric(5,1) check (weight_kg is null or weight_kg between 25 and 250),
  height_cm         numeric(5,1) check (height_cm is null or height_cm between 100 and 230),
  updated_by        uuid references public.profiles(id) on delete set null,
  updated_at        timestamptz not null default now()
);
alter table public.elder_health_profiles enable row level security;
revoke all on public.elder_health_profiles from public, anon, authenticated;
grant select on public.elder_health_profiles to authenticated;
drop policy if exists elder_health_profiles_read on public.elder_health_profiles;
create policy elder_health_profiles_read on public.elder_health_profiles
  for select to authenticated using (elder_id = auth.uid() or public.has_perm(elder_id, 'health'));

-- ── 2. Writes (the elder or the primary caretaker) ──────────────────────────
-- A null argument keeps what is stored; p_replace_conditions = false keeps the stored
-- conditions (Rafiq saving only a weight or a height).
create or replace function public.set_health_profile(
  p_elder uuid, p_conditions text[] default null, p_other text default null, p_allergies text default null,
  p_weight numeric default null, p_height numeric default null, p_replace_conditions boolean default true)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is null or not public.can_manage_medicines(p_elder) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into public.elder_health_profiles as h (elder_id, conditions, other_conditions, allergies, weight_kg, height_cm, updated_by, updated_at)
  values (p_elder, coalesce(p_conditions, '{}'), left(trim(coalesce(p_other, '')), 300), left(trim(coalesce(p_allergies, '')), 300),
          p_weight, p_height, auth.uid(), now())
  on conflict (elder_id) do update set
    conditions       = case when p_replace_conditions and p_conditions is not null then p_conditions else h.conditions end,
    other_conditions = coalesce(left(trim(p_other), 300), h.other_conditions),
    allergies        = coalesce(left(trim(p_allergies), 300), h.allergies),
    weight_kg        = coalesce(p_weight, h.weight_kg),
    height_cm        = coalesce(p_height, h.height_cm),
    updated_by       = auth.uid(),
    updated_at       = now();
end;
$$;
revoke all on function public.set_health_profile(uuid, text[], text, text, numeric, numeric, boolean) from public, anon;
grant execute on function public.set_health_profile(uuid, text[], text, text, numeric, numeric, boolean) to authenticated;

-- One diagnosis from a paper, after the person pressed Yes: a key from the fixed list is
-- added to conditions, any other words are appended to other_conditions (no duplicates).
create or replace function public.add_health_condition(p_elder uuid, p_condition text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  c text := left(trim(coalesce(p_condition, '')), 80);
  keys text[] := array['diabetes', 'high_bp', 'heart', 'cholesterol', 'kidney', 'liver', 'thyroid',
                       'anemia', 'osteoporosis', 'arthritis', 'gout', 'lungs', 'stroke'];
begin
  if auth.uid() is null or not public.can_manage_medicines(p_elder) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if c = '' then return; end if;
  insert into public.elder_health_profiles (elder_id, updated_by) values (p_elder, auth.uid())
  on conflict (elder_id) do nothing;
  if c = any(keys) then
    update public.elder_health_profiles
       set conditions = case when c = any(conditions) then conditions else conditions || c end,
           updated_by = auth.uid(), updated_at = now()
     where elder_id = p_elder;
  else
    update public.elder_health_profiles
       set other_conditions = case
             when position(lower(c) in lower(other_conditions)) > 0 then other_conditions
             when other_conditions = '' then c
             else left(other_conditions || '، ' || c, 300) end,
           updated_by = auth.uid(), updated_at = now()
     where elder_id = p_elder;
  end if;
end;
$$;
revoke all on function public.add_health_condition(uuid, text) from public, anon;
grant execute on function public.add_health_condition(uuid, text) to authenticated;

-- ── 3. Kinds ────────────────────────────────────────────────────────────────
alter table public.rafiq_medical_files drop constraint if exists rafiq_medical_files_kind_check;
alter table public.rafiq_medical_files add constraint rafiq_medical_files_kind_check
  check (kind in ('lab', 'xray', 'document'));

alter table public.rafiq_actions drop constraint if exists rafiq_actions_kind_check;
alter table public.rafiq_actions add constraint rafiq_actions_kind_check
  check (kind in ('add_medicine', 'message_member', 'message_elder', 'add_condition'));

-- Check:
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--    where conname in ('rafiq_medical_files_kind_check', 'rafiq_actions_kind_check');
--   select count(*) from public.elder_health_profiles;
