-- step33d — new readings reach the caregiver's screen at once (founder, 2026-12-03). Safe to
-- apply twice.
--
-- Adds public.vitals to Supabase's realtime publication, so the app can listen for a new
-- reading (e.g. the Salem Band's heart rate, saved once a minute) instead of waiting for its
-- 1-minute refresh. Realtime applies the same row-level security as a normal read: a
-- caregiver only receives readings of an elder they may see (has_perm 'health'); doctors
-- the same as today; nobody else.

do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'vitals') then
    alter publication supabase_realtime add table public.vitals;
  end if;
end $$;
