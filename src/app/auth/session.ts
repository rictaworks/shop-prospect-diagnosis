// Session resolution and the requireSession guard (requirements 2, 11.1).
// In APP_ENV=development the existing dev bypass decides the user (resolveCurrentUser), as before.
// In production only a valid, unexpired, signed session cookie authenticates anyone.
import type { Context, MiddlewareHandler } from 'hono';
import { type CurrentUser, resolveAppEnv, resolveCurrentUser } from '../env';
import { requireBinding, type AuthEnvironment } from './bindings';
import { readCookie, SESSION_COOKIE } from './cookies';
import { AUTH_CONFIG } from './config';
import { randomToken } from './crypto';
import { openToken, sealToken } from './token';

// Creates a new session identifier on every login, so an earlier session value is never reused.
export function createSessionToken(sub: string, secret: string, nowSeconds: number): Promise<string> {
  return sealToken(
    { sub, sid: randomToken(16), exp: nowSeconds + AUTH_CONFIG.session.maxAgeSeconds },
    secret,
  );
}

export async function resolveUser(c: Context<AuthEnvironment>, nowSeconds: number): Promise<CurrentUser | null> {
  const appEnv = resolveAppEnv(c.env.APP_ENV);
  if (appEnv === 'development') return resolveCurrentUser(appEnv, c.env.DEV_AUTH_AS);
  const token = readCookie(c.req.header('cookie'), SESSION_COOKIE);
  if (token === undefined) return null;
  const secret = requireBinding(c.env.SESSION_SECRET, 'SESSION_SECRET');
  const payload = await openToken(token, secret, nowSeconds);
  if (payload === null || typeof payload.sub !== 'string') return null;
  return { sub: payload.sub, isDevelopment: false };
}

// Redirects to sign-in when there is no user. keepNext returns the visitor to this path after login.
export function requireSession(
  deps: { now: () => Date },
  options: { keepNext?: boolean } = {},
): MiddlewareHandler<AuthEnvironment> {
  return async (c, next) => {
    const user = await resolveUser(c, Math.floor(deps.now().getTime() / 1000));
    if (user === null) {
      const target = options.keepNext === true ? `/login?next=${encodeURIComponent(c.req.path)}` : '/login';
      return c.redirect(target, 303);
    }
    c.set('user', user);
    await next();
  };
}
