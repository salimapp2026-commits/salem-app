// The ONE vision call for a photo sent to Rafiq, shared by rafiq-chat (elders) and
// rafiq-family-chat (caregivers). JSON only (parseVision); every reply about a medical
// photo is a fixed template (rafiq_media.ts). Logs are the caller's job (attempts only).
import { type Attempt, type LlmConfig, type ProviderCfg, complete } from './llm.ts';
import { type Vision, VISION_PROMPT, parseVision } from './rafiq_media.ts';

/** Vision models: app_config rafiq_llm.vision.providers, else the chat models; longer timeout. */
export function visionProviders(raw: unknown, cfg: LlmConfig): ProviderCfg[] {
  const v = (raw && typeof raw === 'object' ? (raw as { vision?: { providers?: unknown } }).vision?.providers : null);
  const list = Array.isArray(v) ? (v as ProviderCfg[]).filter((p) => !!p && typeof p.name === 'string' && typeof p.model === 'string') : cfg.providers;
  return list.map((p) => ({ ...p, timeout_ms: Math.max(p.timeout_ms ?? 0, 30000) }));
}

/** b64 = the JPEG's base64 (no data: prefix). v is null when no model answered or the JSON didn't parse. */
export async function seePhoto(cfg: LlmConfig, rawCfg: unknown, apiKey: string | undefined, b64: string, caption: string):
  Promise<{ v: Vision | null; provider: string; attempts: Attempt[] }> {
  const r = await complete(cfg, [
    { role: 'system', content: VISION_PROMPT },
    { role: 'user', content: [{ type: 'text', text: caption ? `The person wrote with it: ${caption}` : 'No caption.' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }] },
  ], { apiKey, json: true, maxTokens: 1200, providers: visionProviders(rawCfg, cfg), fallbackText: '' });
  return { v: r.provider === 'canned' ? null : parseVision(r.text), provider: r.provider, attempts: r.attempts };
}
