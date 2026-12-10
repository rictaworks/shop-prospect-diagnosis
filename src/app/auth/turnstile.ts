import { AUTH_CONFIG } from './config';
import type { FetchLike } from './oauth';

// Server-side Turnstile check (requirements 11.1). Returns false when Cloudflare says the token is not valid.
export async function verifyTurnstile(input: { secret: string; response: string; fetch: FetchLike }): Promise<boolean> {
  const result = await input.fetch(AUTH_CONFIG.turnstile.verifyEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ secret: input.secret, response: input.response }),
  });
  if (!result.ok) throw new Error('TURNSTILE_VERIFY_FAILED');
  const body = (await result.json()) as { success?: unknown };
  return body.success === true;
}
