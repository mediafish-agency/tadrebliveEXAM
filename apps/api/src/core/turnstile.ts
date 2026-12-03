/**
 * Cloudflare Turnstile check (05 §3: before every OTP send and after 3 failed logins). Fails closed: no secret, a
 * timeout or an unreadable answer is a refusal, never a pass.
 */
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function verifyTurnstile(
  response: string,
  remoteIp: string | undefined,
  o: { secret: string | undefined; fetch?: typeof globalThis.fetch },
): Promise<boolean> {
  if (!o.secret || !response || response.length > 2048) return false;
  const body = new URLSearchParams({ secret: o.secret, response });
  if (remoteIp) body.set('remoteip', remoteIp);
  try {
    const r = await (o.fetch ?? fetch)(SITEVERIFY, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (r.status !== 200) return false;
    const json = (await r.json()) as { success?: unknown };
    return json.success === true;
  } catch {
    return false;
  }
}
