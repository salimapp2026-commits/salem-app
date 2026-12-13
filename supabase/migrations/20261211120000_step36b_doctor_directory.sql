-- step36b — The doctor directory (Figma "Doctor directory", 187:2016, Dec 2026).
-- Safe to apply twice. Applied to production 2026-12-11 (Adam said yes).
--
-- A doctor can choose to be listed; nobody is listed until they turn it on. Anyone signed in
-- can then search the listed doctors by name, specialty or clinic, and sees only what a
-- clinic sign would show: name, specialty, clinic address. Never the phone, license number,
-- birthday, photo or anything else on profiles — profiles stays visible to the care circle
-- only (profiles_visible_to_circle is not touched).
--
--   • profiles.clinic_address    text (≤ 200), the doctor writes it in Settings
--   • profiles.directory_listed  the doctor's "List me in the Salem doctor directory" switch
--                                (default off)
--   • doctor_directory(p_query)  the listed doctors, plus two flags about the caller:
--                                in_my_circle — the doctor is an active doctor of a circle the
--                                caller is the elder of or an active member of ("Following");
--                                messaged — the caller and the doctor share a conversation
--                                ("History").
-- Being listed gives nobody access to anything: joining a circle still goes through a code
-- the elder's side makes (create_link_code), and messaging still needs a shared circle.

alter table public.profiles add column if not exists clinic_address text;
alter table public.profiles add column if not exists directory_listed boolean not null default false;

alter table public.profiles drop constraint if exists profiles_clinic_address_len;
alter table public.profiles add constraint profiles_clinic_address_len
  check (clinic_address is null or char_length(clinic_address) <= 200);

-- The person edits their own row (profiles_self_rw); these two columns join the editable ones.
grant update (clinic_address, directory_listed) on public.profiles to authenticated;

create or replace function public.doctor_directory(p_query text default null)
returns table (id uuid, name text, specialty text, clinic_address text, in_my_circle boolean, messaged boolean)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with q as (
    -- The search words as a plain-text pattern (% and _ typed by the person match literally).
    select nullif(replace(replace(replace(trim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_'), '') as s
  )
  select p.id,
         p.display_name,
         p.specialty,
         p.clinic_address,
         exists (
           select 1
             from public.care_circle_members d
             join public.care_circles c on c.id = d.circle_id
            where d.user_id = p.id and d.member_role = 'doctor' and d.status = 'active'
              and (c.elder_id = auth.uid()
                   or exists (select 1 from public.care_circle_members me
                               where me.circle_id = c.id and me.user_id = auth.uid() and me.status = 'active'))
         ),
         exists (
           select 1
             from public.conversation_participants a
             join public.conversation_participants b on b.conversation_id = a.conversation_id
            where a.user_id = auth.uid() and b.user_id = p.id
         )
    from public.profiles p, q
   where auth.uid() is not null
     and p.role::text = 'doctor'
     and p.directory_listed
     and (q.s is null
          or p.display_name ilike '%' || q.s || '%'
          or p.specialty ilike '%' || q.s || '%'
          or p.clinic_address ilike '%' || q.s || '%')
   order by p.display_name nulls last, p.id
   limit 200;
$$;

revoke all on function public.doctor_directory(text) from public, anon;
grant execute on function public.doctor_directory(text) to authenticated;
