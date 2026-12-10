// Cloudflare Turnstile server-side verification (requirements 10, 11.1). Fails explicitly: any
// transport, HTTP or response-shape problem throws TurnstileError. Nothing here falls back to
// "accepted". The fetch implementation is injected; no module-level state.

export const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileErrorCode = 'http_status' | 'malformed_response';

export class TurnstileError extends Error {
  readonly code: TurnstileErrorCode;

  constructor(code: TurnstileErrorCode) {
    super(code);
    this.name = 'TurnstileError';
    this.code = code;
  }
}

export interface TurnstileVerifyInput {
  readonly secret: string;
  /** The `cf-turnstile-response` value posted by the widget. */
  readonly response: string;
  /** Optional client IP for Cloudflare's own checks. Never stored. */
  readonly remoteIp?: string | undefined;
}

/** Returns true only when Cloudflare reports `success: true`. Throws on any other failure. */
export async function verifyTurnstile(
  input: TurnstileVerifyInput,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const body = new FormData();
  body.append('secret', input.secret);
  body.append('response', input.response);
  if (input.remoteIp !== undefined) body.append('remoteip', input.remoteIp);

  const res = await fetchImpl(TURNSTILE_SITEVERIFY_URL, { method: 'POST', body });
  if (!res.ok) throw new TurnstileError('http_status');

  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new TurnstileError('malformed_response');
  }
  if (typeof parsed !== 'object' || parsed === null || typeof (parsed as { success?: unknown }).success !== 'boolean') {
    throw new TurnstileError('malformed_response');
  }
  return (parsed as { success: boolean }).success;
}
