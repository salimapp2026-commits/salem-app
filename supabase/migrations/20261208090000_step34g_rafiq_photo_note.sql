-- step34g: Rafiq remembers photos for follow-up questions (elder AND caregiver chats).
--
-- photo_note = the app's short description of a FOOD or "anything else" photo + the words
-- in it (long numbers masked), exactly the line the chat model already got for that turn.
-- Saved on the sender's own message row so a follow-up ("what time exactly?") still sees it.
-- Never for medical photos (lab, X-ray, medicine box, prescription, pills, wound,
-- emergency): those keep only Rafiq's fixed reply. The photo file itself is not kept.
-- Same retention as the chat row (deleted with it); never in summaries or logs.
--
-- Rollback:
--   alter table public.rafiq_messages drop column if exists photo_note;
--   alter table public.rafiq_family_messages drop column if exists photo_note;
alter table public.rafiq_messages
  add column if not exists photo_note text check (photo_note is null or length(photo_note) <= 1500);
alter table public.rafiq_family_messages
  add column if not exists photo_note text check (photo_note is null or length(photo_note) <= 1500);

-- Check:
-- select table_name, column_name from information_schema.columns
--  where column_name = 'photo_note' and table_schema = 'public';
