import type { Context } from 'hono';
import type { D1Like } from '../adapters/d1/database';
import type { AuthEnvironment } from '../auth/bindings';
import type { FetchLike } from '../auth/oauth';
import { AuthRepository } from '../auth/repository';
import { formatJstSeconds } from '../auth/invitations';
import { resolveAnalyticsToken, type CurrentUser } from '../env';
import { t } from '../i18n';
import type { Shell } from '../views/render';

// Injected dependencies. Tests pass a fetch mock and a fixed clock; production passes the platform fetch and Date.
export type AuthDeps = { fetch: FetchLike; now: () => Date };

export function nowSeconds(deps: AuthDeps): number {
  return Math.floor(deps.now().getTime() / 1000);
}

export function nowJst(deps: AuthDeps): string {
  return formatJstSeconds(deps.now());
}

export function repositoryFor(c: Context<AuthEnvironment>): AuthRepository {
  // D1Database implements the subset of the D1 API that the adapters use.
  return new AuthRepository(c.env.DB as unknown as D1Like);
}

// requireSession sets the user before any handler runs; a missing user here is a programming error.
export function currentUser(c: Context<AuthEnvironment>): CurrentUser {
  const user = c.get('user');
  if (user === null || user === undefined) throw new Error('USER_NOT_SET');
  return user;
}

// Development users are stored with the translated display name, so the dev bypass can create workspaces.
export async function ensureDevelopmentUser(repo: AuthRepository, user: CurrentUser): Promise<void> {
  if (user.isDevelopment && user.displayNameKey !== undefined) await repo.upsertUser(user.sub, t(user.displayNameKey));
}

export function shellOf(c: Context<AuthEnvironment>, user: CurrentUser | null): Shell {
  return {
    t,
    user,
    nonce: c.get('secureHeadersNonce'),
    analyticsToken: resolveAnalyticsToken(c.env.WEB_ANALYTICS_TOKEN),
  };
}

// Characters browsers strip or reinterpret in URLs (control characters, backslash), which could turn
// "/<tab>/host" or "/\host" into a protocol-relative URL.
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f\\]/;

// Only same-site relative paths are kept as a post-login destination (no open redirect).
export function safeNext(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (UNSAFE_PATH_CHARS.test(value)) return undefined;
  if (!value.startsWith('/') || value.startsWith('//')) return undefined;
  return value;
}

export function callbackUrl(requestUrl: string): string {
  return new URL('/auth/google/callback', requestUrl).toString();
}
