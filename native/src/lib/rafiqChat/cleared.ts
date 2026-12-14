/** The account's chat was deleted on the server (user_metadata.rafiq_chat_cleared_at, set there at
 *  the person's request): this phone drops its copy of everything up to that moment too. */
export function dropCleared<T extends { msgs: { at: number }[] }>(s: T, clearedAt: unknown): T {
  const t = typeof clearedAt === 'string' ? Date.parse(clearedAt) : NaN;
  return Number.isNaN(t) || !s.msgs.some((m) => m.at <= t) ? s : { ...s, msgs: s.msgs.filter((m) => m.at > t) };
}
