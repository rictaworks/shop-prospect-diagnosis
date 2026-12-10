// CSRF guard for state-changing requests: the Origin header must equal this request's origin.
// SameSite=Lax cookies alone are not enough for POST from another site, so a missing Origin is refused too.
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}
