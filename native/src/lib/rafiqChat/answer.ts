// What the chat does with rafiq-chat's reply. Pure (tests/rafiqConsent.test.ts).
export type RafiqAnswer =
  | { ok: true; reply: string; provider: string; urgent: boolean; confirm?: boolean; actionId?: string; choices?: string[]; medicineAdded?: boolean }
  | { ok: false; reason: 'daily_limit'; reply: string }
  | { ok: false; reason: 'fallback' };

/** HTTP status + body from rafiq-chat → what the chat does next. Pure (tested). */
export function toAnswer(status: number, body: unknown): RafiqAnswer {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const reply = typeof b.reply === 'string' ? b.reply.trim() : '';
  if (status === 429 && reply) return { ok: false, reason: 'daily_limit', reply };
  if (status === 200 && reply) {
    const choices = Array.isArray(b.choices) ? b.choices.filter((c): c is string => typeof c === 'string' && c.trim() !== '').slice(0, 6) : [];
    return {
      ok: true, reply, provider: typeof b.provider === 'string' ? b.provider : 'unknown', urgent: b.crisis === true || b.urgent === true,
      // step34e: a yes/no question (Rafiq's actions), names to pick from, a medicine was added
      ...(b.confirm === true ? { confirm: true } : {}),
      ...(b.confirm === true && typeof b.action_id === 'string' ? { actionId: b.action_id } : {}),
      ...(choices.length ? { choices } : {}),
      ...(b.medicine_added === true ? { medicineAdded: true } : {}),
    };
  }
  return { ok: false, reason: 'fallback' };
}
