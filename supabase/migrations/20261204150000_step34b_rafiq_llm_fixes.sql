-- step34b — Rafiq chat fixes after the first live check (2026-12-04, scripts/rafiq/chat-live.mjs)
--
--   1. GLM 5.3 Flash returned HTTP 400 on every call. Fireworks documents
--      reasoning_effort 'none' for older GLMs only and says thinking-only models reject
--      it. GLM now runs at 'low', without JSON mode, max_tokens 800 (its reasoning comes
--      back in reasoning_content, not in the reply). The function also retries a 400
--      once with a minimal body, and logs the provider's error code (step 3).
--   2. Extraction (plans + mood) runs on DeepSeek first (thinking off, JSON mode),
--      GLM only as the fallback.
--   3. rafiq_llm_log.error: the provider's error type/code/message, cleaned by
--      safeError() (no quoted strings, no non-ASCII, ≤ 200 chars). Never message text.
--
-- Safe to run twice. Undo: see the bottom.

alter table public.rafiq_llm_log add column if not exists error text;
alter table public.rafiq_llm_log drop constraint if exists rafiq_llm_log_error_len;
alter table public.rafiq_llm_log add constraint rafiq_llm_log_error_len check (error is null or char_length(error) <= 300);

update public.app_config
   set value = value
     || jsonb_build_object(
          'providers', jsonb_build_array(
            jsonb_build_object('name', 'deepseek', 'model', 'accounts/fireworks/models/deepseek-v4p1-flash-1017',
                               'timeout_ms', 15000, 'reasoning_effort', 'none'),
            jsonb_build_object('name', 'glm', 'model', 'accounts/fireworks/models/glm-5p3-flash',
                               'timeout_ms', 20000, 'reasoning_effort', 'low', 'max_tokens', 800, 'json_mode', false)),
          'extract_model', 'accounts/fireworks/models/deepseek-v4p1-flash-1017'),
       updated_at = now()
 where key = 'rafiq_llm';

-- Check:
--   select value->'providers', value->>'extract_model' from public.app_config where key = 'rafiq_llm';
--   select column_name from information_schema.columns where table_name = 'rafiq_llm_log' and column_name = 'error';
--
-- Undo:
--   alter table public.rafiq_llm_log drop column if exists error;
--   update public.app_config set value = jsonb_set(jsonb_set(value, '{providers,1}',
--     '{"name":"glm","model":"accounts/fireworks/models/glm-5p3-flash","timeout_ms":20000,"reasoning_effort":"none"}'),
--     '{extract_model}', '"accounts/fireworks/models/glm-5p3-flash"') where key = 'rafiq_llm';
