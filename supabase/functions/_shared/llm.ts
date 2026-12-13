// Rafiq chat: the model provider layer (Fireworks, OpenAI-compatible). Pure apart from
// the injected fetch, so it is tested without network (tests/rafiqLlm.test.ts).
//
//   primary (DeepSeek) → on error / timeout / empty → fallback (GLM) → the canned
//   Egyptian line. The chat never breaks.
//
// The order, model IDs, timeouts, kill switch and service tier come from
// app_config 'rafiq_llm' (step34a), so they change without a redeploy.
// Logging: only provider, model, latency, tokens, a status code and the provider's
// error code/message cleaned by safeError(). NEVER the prompt, the reply or an image.

/** reasoning_effort: 'none' turns DeepSeek's thinking off. GLM 5.3 Flash rejected the
 *  request with 'none' (live check 2026-12-04: HTTP 400 on every call); Fireworks
 *  documents it for older GLMs only and says thinking-only models reject it. So GLM
 *  runs at 'low', without JSON mode, with a bigger max_tokens so its short reasoning
 *  (returned in reasoning_content, not in the reply) never eats the answer. */
export type ProviderCfg = { name: string; model: string; timeout_ms?: number; reasoning_effort?: string | null; max_tokens?: number; json_mode?: boolean };
export type LlmConfig = {
  llm_enabled: boolean;
  endpoint: string;
  providers: ProviderCfg[];
  extract_model?: string;
  service_tier?: string;
  max_tokens: number;
  temperature: number;
  history: number;
  daily_messages: number;
  daily_images: number;
};

export const DEFAULT_LLM: LlmConfig = {
  llm_enabled: true,
  endpoint: 'https://api.fireworks.ai/inference/v1/chat/completions',
  providers: [
    { name: 'deepseek', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', timeout_ms: 15000, reasoning_effort: 'none' },
    { name: 'glm', model: 'accounts/fireworks/models/glm-5p3-flash', timeout_ms: 20000, reasoning_effort: 'low', max_tokens: 800, json_mode: false },
  ],
  extract_model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017',
  service_tier: 'default',
  max_tokens: 300,
  temperature: 0.4,
  history: 12,
  daily_messages: 150,
  daily_images: 15,
};

export function mergeLlmConfig(server: unknown): LlmConfig {
  const s = (server && typeof server === 'object' ? server : {}) as Partial<LlmConfig>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const providers = Array.isArray(s.providers)
    ? s.providers.filter((p): p is ProviderCfg => !!p && typeof p.name === 'string' && typeof p.model === 'string' && p.model.length > 0)
    : DEFAULT_LLM.providers;
  return {
    llm_enabled: s.llm_enabled !== false,
    endpoint: typeof s.endpoint === 'string' && s.endpoint.startsWith('https://') ? s.endpoint : DEFAULT_LLM.endpoint,
    providers,
    extract_model: typeof s.extract_model === 'string' ? s.extract_model : DEFAULT_LLM.extract_model,
    service_tier: typeof s.service_tier === 'string' ? s.service_tier : DEFAULT_LLM.service_tier,
    max_tokens: num(s.max_tokens, DEFAULT_LLM.max_tokens),
    temperature: num(s.temperature, DEFAULT_LLM.temperature),
    history: num(s.history, DEFAULT_LLM.history),
    daily_messages: num(s.daily_messages, DEFAULT_LLM.daily_messages),
    daily_images: num(s.daily_images, DEFAULT_LLM.daily_images),
  };
}

export type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string | Part[] };

export type Attempt = { provider: string; model: string; latency_ms: number; status: string; tokens_in: number | null; tokens_out: number | null; error?: string | null };
export type LlmResult = {
  text: string;
  provider: string;            // deepseek | glm | canned
  model: string | null;
  attempts: Attempt[];
};

export const CANNED = {
  ar_m: 'معلش يا حاج، مش قادر أرد دلوقتي، هكلمك تاني بعد شوية 🌿',
  ar_f: 'معلش يا حاجة، مش قادر أرد دلوقتي، هكلمك تاني بعد شوية 🌿',
  en: 'Sorry, I can\'t answer right now. I\'ll talk to you again in a little while 🌿',
};
export function canned(lang: 'ar' | 'en', female = false): string {
  return lang === 'en' ? CANNED.en : female ? CANNED.ar_f : CANNED.ar_m;
}

/** Some models still wrap hidden reasoning in <think>…</think>; never show it. */
export function cleanReply(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim();
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type CompleteOpts = {
  apiKey: string | undefined;
  fetchImpl?: FetchLike;
  json?: boolean;              // JSON mode (extraction)
  maxTokens?: number;
  providers?: ProviderCfg[];   // override (e.g. the extraction model only)
  fallbackText: string;        // the canned line in the right language / gender
  now?: () => number;
};

/** The request body for ONE provider. Per model: each provider sends only what it
 *  accepts (ProviderCfg.reasoning_effort, .json_mode, .max_tokens). 'minimal' = model,
 *  messages, max_tokens, temperature only: the one retry after an HTTP 400, so a model
 *  that rejects a parameter still answers instead of dropping to the next one. */
export function buildRequest(cfg: LlmConfig, p: ProviderCfg, messages: ChatMsg[], o: { json?: boolean; maxTokens?: number }, mode: 'full' | 'minimal' = 'full'): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: p.model,
    messages,
    max_tokens: Math.max(o.maxTokens ?? cfg.max_tokens, p.max_tokens ?? 0),
    temperature: cfg.temperature,
  };
  if (mode === 'minimal') return body;
  if (p.reasoning_effort) body.reasoning_effort = p.reasoning_effort;
  if (cfg.service_tier && cfg.service_tier !== 'default') body.service_tier = cfg.service_tier;
  if (o.json && p.json_mode !== false) body.response_format = { type: 'json_object' };
  return body;
}

/** A provider's error, safe to log: type / code / param / message only, and from the
 *  message: every quoted string removed unless it is one short token ("none",
 *  'json_object'), every non-ASCII character removed (no Arabic text), and every run of
 *  3+ words that also appears in the person's own messages (`avoid`) removed, so an
 *  echoed "I feel lonely today" can never be stored. At most 200 characters. */
export function safeError(raw: unknown, avoid = ''): string | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const e = (r.error && typeof r.error === 'object' ? r.error : r) as Record<string, unknown>;
  const parts = [e.type, e.code, e.param, typeof r.error === 'string' ? r.error : e.message ?? e.detail]
    .filter((x) => typeof x === 'string' || typeof x === 'number').map(String);
  let out = parts.join(' | ')
    .replace(/"([^"]*)"|'([^']*)'|`([^`]*)`/g, (m, a, b, c) => (/^[\w.\-:/]{1,24}$/.test(a ?? b ?? c ?? '') ? m : '"..."'))
    .replace(/[^\x20-\x7E]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = (t: string) => t.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const mine = ` ${words(avoid).join(' ')} `;
  if (mine.trim()) {
    const w = out.split(' ');
    const drop = new Array(w.length).fill(false);
    for (let k = 0; k + 3 <= w.length; k++) {
      const run = words(w.slice(k, k + 3).join(' '));
      if (run.length === 3 && mine.includes(` ${run.join(' ')} `)) drop[k] = drop[k + 1] = drop[k + 2] = true;
    }
    out = w.map((x, k) => (drop[k] ? '…' : x)).join(' ').replace(/(… ?)+/g, '... ').replace(/[^\x20-\x7E]/g, '').trim();
  }
  return out.slice(0, 200) || null;
}

export async function complete(cfg: LlmConfig, messages: ChatMsg[], opts: CompleteOpts): Promise<LlmResult> {
  const attempts: Attempt[] = [];
  const now = opts.now ?? (() => Date.now());
  const doFetch = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  if (!cfg.llm_enabled || !opts.apiKey) {
    return { text: opts.fallbackText, provider: 'canned', model: null, attempts };
  }
  // What the person wrote (never the system prompt): kept out of any logged error.
  const personText = messages.filter((m) => m.role !== 'system')
    .map((m) => (typeof m.content === 'string' ? m.content : m.content.map((x) => (x.type === 'text' ? x.text : '')).join(' '))).join(' ');
  const queue: { p: ProviderCfg; mode: 'full' | 'minimal' }[] = (opts.providers ?? cfg.providers).map((p) => ({ p, mode: 'full' }));
  for (let qi = 0; qi < queue.length; qi++) {
    const { p, mode } = queue[qi];
    const t0 = now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), p.timeout_ms ?? 15000);
    let status = 'error';
    let error: string | null = null;
    let tokensIn: number | null = null;
    let tokensOut: number | null = null;
    try {
      const res = await doFetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify(buildRequest(cfg, p, messages, opts, mode)),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        status = `http_${res.status}`;
        error = safeError(await res.json().catch(() => null), personText);
        if (res.status === 400 && mode === 'full') queue.splice(qi + 1, 0, { p, mode: 'minimal' });
      } else {
        const data = (await res.json()) as {
          choices?: { message?: { content?: string | null }; finish_reason?: string }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        tokensIn = data.usage?.prompt_tokens ?? null;
        tokensOut = data.usage?.completion_tokens ?? null;
        const text = cleanReply(data.choices?.[0]?.message?.content ?? '');
        if (text) {
          clearTimeout(timer);
          attempts.push({ provider: p.name, model: p.model, latency_ms: now() - t0, status: mode === 'minimal' ? 'ok_minimal' : 'ok', tokens_in: tokensIn, tokens_out: tokensOut, error: null });
          return { text, provider: p.name, model: p.model, attempts };
        }
        status = 'empty';
        error = data.choices?.[0]?.finish_reason ? `finish_reason ${data.choices[0].finish_reason}` : null;
      }
    } catch (e) {
      status = (e as Error)?.name === 'AbortError' ? 'timeout' : 'error';
    } finally {
      clearTimeout(timer);
    }
    attempts.push({ provider: p.name, model: p.model, latency_ms: now() - t0, status: mode === 'minimal' ? `${status}_minimal` : status, tokens_in: tokensIn, tokens_out: tokensOut, error });
  }
  return { text: opts.fallbackText, provider: 'canned', model: null, attempts };
}

/** 'deepseek' | 'glm' | 'model' from a Fireworks model ID (for logs, never 'extract'). */
export function familyOf(model: string): string {
  const m = model.toLowerCase();
  return m.includes('deepseek') ? 'deepseek' : m.includes('glm') ? 'glm' : 'model';
}

/** Cost in US dollars for one attempt (Fireworks serverless list prices, 2026-12-04). */
export const PRICES: Record<string, { in: number; out: number }> = {
  deepseek: { in: 0.30, out: 1.20 },
  glm: { in: 0.15, out: 0.50 },
};
export function costUsd(a: Attempt): number {
  const p = PRICES[a.provider];
  if (!p) return 0;
  return ((a.tokens_in ?? 0) * p.in + (a.tokens_out ?? 0) * p.out) / 1_000_000;
}
