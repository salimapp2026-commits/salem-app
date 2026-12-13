// Internal-only edge functions (verify_jwt off): the caller must present the service-role
// key (Vault → _post_edge, cron) as Bearer or apikey. A missing key on the server rejects
// everything. Constant-time compare. Tested in tests/internalAuth.test.ts.
export function isInternalCall(headers: { get(name: string): string | null }, serviceKey: string | undefined): boolean {
  if (!serviceKey || serviceKey.length < 20) return false;
  const bearer = (headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  return same(bearer, serviceKey) || same(headers.get('apikey') ?? '', serviceKey);
}

function same(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
