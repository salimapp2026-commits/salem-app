-- step34a — Rafiq chat with a language model (Fireworks), phase A–D tables.
-- Design: docs/rafiq-chat-design.md. Safe to apply twice.
--
-- What changes: the elder's Rafiq chat moves from the phone to the server, because the
-- model needs the history. Rule 5 holds: ONLY THE ELDER reads the chat. Caregivers see
-- a concern flag, plan activity, and lab/X-ray entries, and only what the elder opted
-- in to. Doctors see none of it.
--
--   app_config 'rafiq_llm'        model IDs + order, llm_enabled kill switch, limits,
--                                 service tier, Whisper hosts. No secrets (the key is an
--                                 edge secret).
--                                 access.mode 'test_only' (Adam, 2026-12-04): until the privacy
--                                 policy is updated, only @salem.test accounts and the listed
--                                 user_ids (Adam's elder "Ahmed") can turn Rafiq chat on.
--                                 Later: update … set value = jsonb_set(value, '{access,mode}', '"all"')
--   rafiq_llm_available()         may the caller use it (the app shows the consent screen only then)
--   profiles.rafiq_*              consent: chat (off until the consent screen), voice
--                                 (off), mood sharing (off), image sharing (off), consent time
--   set_rafiq_consent()           the elder's own switches
--   rafiq_messages                the chat. Elder reads/deletes their own. Rows are written
--                                 by the rafiq-chat edge function (service role).
--   rafiq_plans                   "I'll cook molokhia today" → cook, due ~3 h
--   rafiq_mood_signals            a score −2..+2 + short tags a day. No text.
--   rafiq_concerns                low mood on ≥4 of 7 days (phase C). Caregivers read it
--                                 only when mood sharing is on.
--   rafiq_medical_files           lab report / X-ray photos the elder sent. Caregivers
--                                 read them only when image sharing is on.
--   rafiq_usage + rafiq_take_quota()   150 messages / 15 images a day per elder
--   rafiq_llm_log                 latency, tokens, provider, status. NEVER text or images.
--   bucket rafiq-images           <elder_id>/<uuid>.jpg, private
--   bucket rafiq-audio            <elder_id>/<uuid>.m4a, private, the elder only. Each clip is
--                                 deleted by rafiq-chat right after transcription (Whisper v3
--                                 on Fireworks; its endpoint is set in code / added to this
--                                 config in phase D1). Mood comes from the words, never the tone.
--   raise_rafiq_urgent()          "pain after a fall" (text) or an injury photo → an
--                                 urgent push to the caregivers (never doctors), like
--                                 raise_crisis_alert
--   rafiq_family_summary()        what the caregiver's Rafiq card shows

-- ── 1. Config ────────────────────────────────────────────────────────────────
insert into public.app_config (key, value)
values ('rafiq_llm', '{
  "llm_enabled": true,
  "endpoint": "https://api.fireworks.ai/inference/v1/chat/completions",
  "providers": [
    {"name": "deepseek", "model": "accounts/fireworks/models/deepseek-v4p1-flash-1017", "timeout_ms": 15000, "reasoning_effort": "none"},
    {"name": "glm",      "model": "accounts/fireworks/models/glm-5p3-flash",            "timeout_ms": 20000, "reasoning_effort": "none"}
  ],
  "extract_model": "accounts/fireworks/models/glm-5p3-flash",
  "stt": {
    "model": "whisper-v3",
    "hosts": {
      "whisper-v3": "https://audio-prod.us-virginia-1.direct.fireworks.ai",
      "whisper-v3-turbo": "https://audio-turbo.us-virginia-1.direct.fireworks.ai"
    }
  },
  "access": {
    "mode": "test_only",
    "email_suffix": "@salem.test",
    "user_ids": ["00000000-0000-4000-a000-0000000000ff"]
  },
  "max_audio_seconds": 60,
  "service_tier": "default",
  "max_tokens": 300,
  "temperature": 0.4,
  "history": 12,
  "daily_messages": 150,
  "daily_images": 15,
  "daily_audio": 60
}'::jsonb)
on conflict (key) do nothing;

-- ── 2. Consent (on the elder's profile) ──────────────────────────────────────
alter table public.profiles add column if not exists rafiq_chat_enabled          boolean not null default false;
alter table public.profiles add column if not exists rafiq_voice_enabled         boolean not null default false;
alter table public.profiles add column if not exists rafiq_mood_sharing_enabled  boolean not null default false;
alter table public.profiles add column if not exists rafiq_image_sharing_enabled boolean not null default false;
alter table public.profiles add column if not exists rafiq_consent_at            timestamptz;

create or replace function public.rafiq_llm_available()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((
    select case
             when not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'elder') then false
             when coalesce(c.value->'access'->>'mode', 'test_only') = 'all' then true
             else auth.uid()::text in (select jsonb_array_elements_text(coalesce(c.value->'access'->'user_ids', '[]'::jsonb)))
                  or coalesce((select u.email from auth.users u where u.id = auth.uid()), '')
                     like '%' || coalesce(nullif(c.value->'access'->>'email_suffix', ''), '@salem.test')
           end
      from public.app_config c where c.key = 'rafiq_llm'), false);
$$;

create or replace function public.set_rafiq_consent(p_chat boolean, p_mood boolean, p_images boolean, p_voice boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (select 1 from public.profiles p where p.id = v_uid and p.role = 'elder') then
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
         rafiq_consent_at            = now()
   where id = v_uid;
end;
$$;

-- Caregiver access to what the elder shared. Elder: always. Primary caretaker / family
-- with the health permission (never doctors): only if the elder switched that kind on.
create or replace function public._rafiq_shared_with_me(p_elder uuid, p_what text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select p_elder = auth.uid() or (
    public._can_read_mood(p_elder) and coalesce((
      select case p_what
               when 'mood'   then p.rafiq_mood_sharing_enabled
               when 'images' then p.rafiq_image_sharing_enabled
               else false end
        from public.profiles p where p.id = p_elder), false));
$$;

-- ── 3. Tables ────────────────────────────────────────────────────────────────
create table if not exists public.rafiq_messages (
  id          uuid primary key default gen_random_uuid(),
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  role        text not null check (role in ('elder', 'rafiq')),
  text        text not null default '' check (length(text) <= 4000),
  image_path  text,
  kind        text not null default 'chat' check (kind in ('chat', 'checkin', 'followup')),
  provider    text,                          -- deepseek | glm | canned | crisis | rules
  created_at  timestamptz not null default now()
);
create index if not exists rafiq_messages_elder_time on public.rafiq_messages (elder_id, created_at desc);
alter table public.rafiq_messages enable row level security;
drop policy if exists rafiq_messages_own_read on public.rafiq_messages;
create policy rafiq_messages_own_read on public.rafiq_messages for select to authenticated
  using (elder_id = auth.uid());
drop policy if exists rafiq_messages_own_delete on public.rafiq_messages;
create policy rafiq_messages_own_delete on public.rafiq_messages for delete to authenticated
  using (elder_id = auth.uid());

create table if not exists public.rafiq_plans (
  id                 uuid primary key default gen_random_uuid(),
  elder_id           uuid not null references public.profiles(id) on delete cascade,
  activity           text not null check (activity in ('cook', 'walk', 'visit', 'doctor', 'other')),
  description        text not null default '' check (length(description) <= 200),
  due_at             timestamptz not null,
  status             text not null default 'pending' check (status in ('pending', 'asked', 'done', 'skipped')),
  source_message_id  uuid references public.rafiq_messages(id) on delete set null,
  asked_at           timestamptz,
  updated_at         timestamptz not null default now(),
  created_at         timestamptz not null default now()
);
create index if not exists rafiq_plans_due on public.rafiq_plans (status, due_at);
create index if not exists rafiq_plans_elder on public.rafiq_plans (elder_id, created_at desc);
alter table public.rafiq_plans enable row level security;
drop policy if exists rafiq_plans_own_read on public.rafiq_plans;
create policy rafiq_plans_own_read on public.rafiq_plans for select to authenticated
  using (elder_id = auth.uid());

create table if not exists public.rafiq_mood_signals (
  id          uuid primary key default gen_random_uuid(),
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  day         date not null,
  score       smallint not null check (score between -2 and 2),
  signals     jsonb not null default '[]'::jsonb,     -- short tags only, e.g. ["low_energy"]
  created_at  timestamptz not null default now()
);
create index if not exists rafiq_mood_signals_elder_day on public.rafiq_mood_signals (elder_id, day);
alter table public.rafiq_mood_signals enable row level security;
drop policy if exists rafiq_mood_signals_own_read on public.rafiq_mood_signals;
create policy rafiq_mood_signals_own_read on public.rafiq_mood_signals for select to authenticated
  using (elder_id = auth.uid());

create table if not exists public.rafiq_concerns (
  id           uuid primary key default gen_random_uuid(),
  elder_id     uuid not null references public.profiles(id) on delete cascade,
  type         text not null default 'low_mood_sustained' check (type in ('low_mood_sustained')),
  started_on   date not null,
  notified_at  timestamptz,
  status       text not null default 'open' check (status in ('open', 'seen', 'closed')),
  created_at   timestamptz not null default now()
);
create index if not exists rafiq_concerns_elder on public.rafiq_concerns (elder_id, created_at desc);
alter table public.rafiq_concerns enable row level security;
drop policy if exists rafiq_concerns_shared_read on public.rafiq_concerns;
create policy rafiq_concerns_shared_read on public.rafiq_concerns for select to authenticated
  using (public._rafiq_shared_with_me(elder_id, 'mood'));

create table if not exists public.rafiq_medical_files (
  id          uuid primary key default gen_random_uuid(),
  elder_id    uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('lab', 'xray')),
  image_path  text not null,
  summary_en  text not null default '',
  summary_ar  text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists rafiq_medical_files_elder on public.rafiq_medical_files (elder_id, created_at desc);
alter table public.rafiq_medical_files enable row level security;
drop policy if exists rafiq_medical_files_shared_read on public.rafiq_medical_files;
create policy rafiq_medical_files_shared_read on public.rafiq_medical_files for select to authenticated
  using (public._rafiq_shared_with_me(elder_id, 'images'));

-- Usage + log: service role only (RLS on, no policies).
create table if not exists public.rafiq_usage (
  elder_id  uuid not null references public.profiles(id) on delete cascade,
  day       date not null,
  messages  integer not null default 0,
  images    integer not null default 0,
  audio     integer not null default 0,
  primary key (elder_id, day)
);
alter table public.rafiq_usage enable row level security;

create table if not exists public.rafiq_llm_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  elder_id    uuid,
  purpose     text not null,                -- chat | extract | vision | stt | eval
  provider    text not null,                -- deepseek | glm | whisper | canned | crisis
  model       text,
  latency_ms  integer,
  tokens_in   integer,
  tokens_out  integer,
  status      text not null                 -- ok | timeout | http_<code> | blocked | error
);
create index if not exists rafiq_llm_log_time on public.rafiq_llm_log (created_at desc);
alter table public.rafiq_llm_log enable row level security;

revoke all on public.rafiq_messages, public.rafiq_plans, public.rafiq_mood_signals, public.rafiq_concerns,
              public.rafiq_medical_files, public.rafiq_usage, public.rafiq_llm_log from anon, authenticated;
grant select on public.rafiq_messages, public.rafiq_plans, public.rafiq_mood_signals, public.rafiq_concerns,
              public.rafiq_medical_files to authenticated;
grant delete on public.rafiq_messages to authenticated;

-- Atomic daily quota (Cairo day). Returns true and counts it, or false when over the limit.
create or replace function public.rafiq_take_quota(p_elder uuid, p_image boolean default false, p_audio boolean default false)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_cfg  jsonb := coalesce((select value from public.app_config where key = 'rafiq_llm'), '{}'::jsonb);
  v_maxm int   := coalesce((v_cfg->>'daily_messages')::int, 150);
  v_maxi int   := coalesce((v_cfg->>'daily_images')::int, 15);
  v_maxa int   := coalesce((v_cfg->>'daily_audio')::int, 60);
  v_day  date  := (now() at time zone 'Africa/Cairo')::date;
  v_n    int;
begin
  insert into public.rafiq_usage as u (elder_id, day, messages, images, audio)
  values (p_elder, v_day, 1, case when p_image then 1 else 0 end, case when p_audio then 1 else 0 end)
  on conflict (elder_id, day) do update
     set messages = u.messages + 1,
         images   = u.images + case when p_image then 1 else 0 end,
         audio    = u.audio + case when p_audio then 1 else 0 end
   where u.messages < v_maxm and (not p_image or u.images < v_maxi) and (not p_audio or u.audio < v_maxa);
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$$;
revoke all on function public.rafiq_take_quota(uuid, boolean, boolean) from public, anon, authenticated;

-- ── 4. Images bucket ─────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rafiq-images', 'rafiq-images', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "rafiq-images elder write" on storage.objects;
create policy "rafiq-images elder write" on storage.objects for insert to authenticated
  with check (bucket_id = 'rafiq-images'
              and split_part(name, '/', 1) = auth.uid()::text
              and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'elder'));
drop policy if exists "rafiq-images read" on storage.objects;
create policy "rafiq-images read" on storage.objects for select to authenticated
  using (bucket_id = 'rafiq-images'
         and public._rafiq_shared_with_me(nullif(split_part(name, '/', 1), '')::uuid, 'images'));
drop policy if exists "rafiq-images elder delete" on storage.objects;
create policy "rafiq-images elder delete" on storage.objects for delete to authenticated
  using (bucket_id = 'rafiq-images' and split_part(name, '/', 1) = auth.uid()::text);

-- Voice clips: the elder only (never caregivers or doctors), deleted after transcription.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rafiq-audio', 'rafiq-audio', false, 2097152, array['audio/mp4', 'audio/m4a', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/webm', 'audio/ogg'])
on conflict (id) do nothing;

drop policy if exists "rafiq-audio elder write" on storage.objects;
create policy "rafiq-audio elder write" on storage.objects for insert to authenticated
  with check (bucket_id = 'rafiq-audio'
              and split_part(name, '/', 1) = auth.uid()::text
              and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'elder'));
drop policy if exists "rafiq-audio elder read" on storage.objects;
create policy "rafiq-audio elder read" on storage.objects for select to authenticated
  using (bucket_id = 'rafiq-audio' and split_part(name, '/', 1) = auth.uid()::text);
drop policy if exists "rafiq-audio elder delete" on storage.objects;
create policy "rafiq-audio elder delete" on storage.objects for delete to authenticated
  using (bucket_id = 'rafiq-audio' and split_part(name, '/', 1) = auth.uid()::text);

-- ── 5. Urgent alert from the chat ────────────────────────────────────────────
-- p_reason: 'pain_after_fall' (the elder wrote it) | 'injury_photo' (a photo of a fall,
-- blood or an injury). Same shape as raise_crisis_alert: source rafiq_chat (hidden from
-- doctors by alerts_crisis_select), no_fanout + its own push, one per 30 minutes.
create or replace function public.raise_rafiq_urgent(p_reason text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_row  public.health_alerts;
  v_id   uuid;
  v_name text;
  v_loc  jsonb;
  v_en   text;
  v_ar   text;
begin
  if v_uid is null or not exists (select 1 from public.care_circles where elder_id = v_uid) then
    raise exception 'raise_rafiq_urgent: elders only' using errcode = '42501';
  end if;
  if p_reason not in ('pain_after_fall', 'injury_photo') then
    raise exception 'raise_rafiq_urgent: unknown reason' using errcode = '22023';
  end if;

  select a.id into v_id
    from public.health_alerts a
   where a.elder_id = v_uid and a.kind = 'rafiq'
     and a.payload->>'source' = 'rafiq_chat' and a.payload->>'reason' = p_reason
     and a.created_at > now() - interval '30 minutes'
   order by a.created_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.health_alerts (elder_id, kind, severity, payload)
  values (v_uid, 'rafiq', 'critical',
          jsonb_build_object('source', 'rafiq_chat', 'reason', p_reason, 'no_fanout', true, 'raised_by', v_uid))
  returning * into v_row;

  begin
    select coalesce(nullif(split_part(trim(coalesce(display_name, '')), ' ', 1), ''), 'Your family member')
      into v_name from public.profiles where id = v_uid;
    if p_reason = 'pain_after_fall' then
      v_en := v_name || ' told Rafiq they are in pain after a fall. They need a medical check today. Please call them now.';
      v_ar := v_name || ' قال لرفيق إنه تعبان بعد ما وقع. محتاج كشف النهارده. من فضلك اتصل بيه دلوقتي.';
    else
      v_en := v_name || ' sent Rafiq a photo that may show an injury. Please call them now.';
      v_ar := v_name || ' بعت لرفيق صورة ممكن يكون فيها إصابة. من فضلك اتصل بيه دلوقتي.';
    end if;
    v_loc := public._emergency_location(v_row.id, v_uid);
    perform public._post_edge('notify-fanout', jsonb_build_object(
      'elder_id', v_uid,
      'severity', 'critical',
      'source_kind', 'sos',
      'source_id', v_row.id,
      'exclude_roles', jsonb_build_array('doctor'),
      'title_ar', v_name || ' may need you now',
      'body_ar', v_en,
      'texts', jsonb_build_object(
        'en', jsonb_build_object('title', v_name || ' may need you now', 'body', v_en),
        'ar', jsonb_build_object('title', v_name || ' محتاجك دلوقتي', 'body', v_ar)),
      'location', v_loc));
  exception when others then
    raise warning 'salem: rafiq urgent push failed for alert %: %', v_row.id, sqlerrm;
  end;
  return v_row.id;
end;
$$;

-- ── 6. Caregiver card ────────────────────────────────────────────────────────
-- Nothing from the chat text. Concern + plan activity only with mood sharing on;
-- lab/X-ray entries only with image sharing on. Doctors get nothing.
create or replace function public.rafiq_family_summary(p_elder uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_mood   boolean := public._rafiq_shared_with_me(p_elder, 'mood');
  v_images boolean := public._rafiq_shared_with_me(p_elder, 'images');
begin
  if auth.uid() is null or not public._can_read_mood(p_elder) then
    raise exception 'rafiq_family_summary: not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'chat_enabled', coalesce((select rafiq_chat_enabled from public.profiles where id = p_elder), false),
    'mood_shared', v_mood,
    'images_shared', v_images,
    'concern', case when v_mood then (
        select jsonb_build_object('id', c.id, 'type', c.type, 'started_on', c.started_on, 'status', c.status, 'notified_at', c.notified_at)
          from public.rafiq_concerns c
         where c.elder_id = p_elder and c.status <> 'closed'
         order by c.created_at desc limit 1) end,
    'plans', case when v_mood then coalesce((
        select jsonb_agg(jsonb_build_object('activity', x.activity, 'status', x.status, 'due_at', x.due_at) order by x.due_at desc)
          from (select activity, status, due_at from public.rafiq_plans
                 where elder_id = p_elder and due_at > now() - interval '7 days'
                 order by due_at desc limit 10) x), '[]'::jsonb) end,
    'files', case when v_images then coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'image_path', f.image_path,
                                            'summary_en', f.summary_en, 'summary_ar', f.summary_ar, 'created_at', f.created_at)
                         order by f.created_at desc)
          from (select * from public.rafiq_medical_files where elder_id = p_elder order by created_at desc limit 20) f), '[]'::jsonb) end);
end;
$$;

-- ── 7. Grants ────────────────────────────────────────────────────────────────
revoke all on function public.rafiq_llm_available() from public, anon;
grant execute on function public.rafiq_llm_available() to authenticated;
revoke all on function public.set_rafiq_consent(boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_rafiq_consent(boolean, boolean, boolean, boolean) to authenticated;
revoke all on function public._rafiq_shared_with_me(uuid, text) from public, anon;
grant execute on function public._rafiq_shared_with_me(uuid, text) to authenticated;
revoke all on function public.raise_rafiq_urgent(text) from public, anon;
grant execute on function public.raise_rafiq_urgent(text) to authenticated;
revoke all on function public.rafiq_family_summary(uuid) from public, anon;
grant execute on function public.rafiq_family_summary(uuid) to authenticated;

-- Check (read-only):
-- select proname, prosecdef, proconfig from pg_proc where proname in
--   ('rafiq_llm_available','set_rafiq_consent','_rafiq_shared_with_me','rafiq_take_quota','raise_rafiq_urgent','rafiq_family_summary');
-- select tablename, policyname from pg_policies where tablename like 'rafiq_%' or policyname like 'rafiq-%';
-- select id, public from storage.buckets where id in ('rafiq-images', 'rafiq-audio');
