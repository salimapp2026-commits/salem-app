-- step35b: a meal plan for a whole month (founder 2026-12-08) is four weeks of day lines and
-- can pass the old 4000-character cap on a chat message. Raise it to 12000 on both Rafiq chats.
-- Rollback: put back check (length(text) <= 4000) (only when no row is longer).
alter table public.rafiq_messages drop constraint if exists rafiq_messages_text_check;
alter table public.rafiq_messages add constraint rafiq_messages_text_check check (length(text) <= 12000);
alter table public.rafiq_family_messages drop constraint if exists rafiq_family_messages_text_check;
alter table public.rafiq_family_messages add constraint rafiq_family_messages_text_check check (length(text) <= 12000);
-- Check:
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--    where conname in ('rafiq_messages_text_check', 'rafiq_family_messages_text_check');
