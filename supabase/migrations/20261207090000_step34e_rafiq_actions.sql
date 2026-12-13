-- step34e — Rafiq does things, not only talks (founder, 2026-12-07). Safe to apply twice.
-- Needs step34a (rafiq_messages) and step34d (rafiq_family_messages).
--
--   1. The elder adds a medicine by talking to Rafiq: Rafiq asks for the name, the dose
--      and the times, reads them back, and adds it only after the elder says yes
--      (add_medicine with the ELDER's own sign-in, as from the Medicines screen). The
--      primary caretaker gets a push.
--   2. The elder asks Rafiq to tell a circle member something: Rafiq shows the exact
--      words and sends them as the elder's own in-app message after a yes.
--   3. A caregiver asks Rafiq to tell the elder something (family chat): after a yes,
--      the words appear in the elder's Rafiq chat as "<caregiver> says: …" (kind
--      'relay') and the elder gets a push.
--
-- rafiq_actions holds the draft between turns (one open draft per person, 30 minutes).
-- Server only: no client reads or writes it. Text in it is the person's own words, kept
-- only until done / cancelled / expired, then cleared by the edge function.
--
-- Undo:
--   drop table if exists public.rafiq_actions;
--   alter table public.rafiq_messages drop constraint if exists rafiq_messages_kind_check;
--   alter table public.rafiq_messages add constraint rafiq_messages_kind_check
--     check (kind in ('chat', 'checkin', 'followup'));

-- ── 1. A caregiver's words in the elder's Rafiq chat ────────────────────────
alter table public.rafiq_messages drop constraint if exists rafiq_messages_kind_check;
alter table public.rafiq_messages add constraint rafiq_messages_kind_check
  check (kind in ('chat', 'checkin', 'followup', 'relay'));

-- ── 2. Drafts between turns ─────────────────────────────────────────────────
create table if not exists public.rafiq_actions (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null references public.profiles(id) on delete cascade,  -- who talks to Rafiq
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('add_medicine', 'message_member', 'message_elder')),
  draft       jsonb not null default '{}'::jsonb check (length(draft::text) <= 4000),
  status      text not null default 'open' check (status in ('open', 'done', 'cancelled', 'expired')),
  expires_at  timestamptz not null default now() + interval '30 minutes',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists rafiq_actions_one_open on public.rafiq_actions (author_id) where status = 'open';
create index if not exists rafiq_actions_author_day on public.rafiq_actions (author_id, kind, created_at desc);
alter table public.rafiq_actions enable row level security;   -- no policies: server only
revoke all on public.rafiq_actions from public, anon, authenticated;
