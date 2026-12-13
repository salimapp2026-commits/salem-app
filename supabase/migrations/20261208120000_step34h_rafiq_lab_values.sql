-- step34h: compare a new lab result with the previous one (founder, 2026-12-08: say if it's
-- better, and if not, advise a doctor visit).
-- lab_values = the values the lab MARKED (high / low) as Rafiq read them: [{test, value, unit,
-- flag}]. Only for kind 'lab'. Same row, same RLS and retention as the file itself.
-- Older files have none: the first result after this has nothing to compare with.
--
-- Rollback: alter table public.rafiq_medical_files drop column if exists lab_values;
alter table public.rafiq_medical_files
  add column if not exists lab_values jsonb check (lab_values is null or jsonb_typeof(lab_values) = 'array');

-- Check: select column_name from information_schema.columns where table_name = 'rafiq_medical_files';
