import type { Context, MiddlewareHandler } from 'hono';
import type { D1Like } from '../adapters/d1/database';
import type { AuthEnvironment } from '../auth/bindings';
import type { FetchLike } from '../auth/oauth';
import { AuthRepository } from '../auth/repository';
import { formatJstSeconds } from '../auth/invitations';
import { requireSession } from '../auth/session';
import { resolveAnalyticsToken, type CurrentUser } from '../env';
import type { Translate } from '../i18n';
import { DEFAULT_LOCALE } from '../i18n/locale';
import { translatorFor } from '../i18n/packs';
import { resolveSiteBaseUrl } from '../site-links';
import type { Shell } from '../views/render';
import type { SidebarInfo, SidebarWorkspace } from '../views/layout';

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

// Development users are stored with their display name, so the dev bypass can create workspaces.
// The stored name is always in the default language: a row must not depend on the language of whoever signs in first.
export async function ensureDevelopmentUser(repo: AuthRepository, user: CurrentUser): Promise<void> {
  if (user.isDevelopment && user.displayNameKey !== undefined) {
    await repo.upsertUser(user.sub, translatorFor(DEFAULT_LOCALE)(user.displayNameKey));
  }
}

// The reads the sidebar needs. AuthRepository satisfies it; tests pass a fake.
export type SidebarSource = {
  getUser(sub: string): Promise<{ sub: string; displayName: string } | null>;
  listUserWorkspaces(sub: string): Promise<SidebarWorkspace[]>;
};

// Builds the sidebar context for a signed-in user. Development users show their fixed display name.
// A signed-in user without a users row is an explicit error (no placeholder name).
export async function sidebarOf(
  source: SidebarSource,
  user: CurrentUser,
  workspaceId: string | undefined,
  t: Translate,
): Promise<SidebarInfo> {
  const displayName =
    user.isDevelopment && user.displayNameKey !== undefined
      ? t(user.displayNameKey)
      : (await source.getUser(user.sub))?.displayName;
  if (displayName === undefined) throw new Error('USER_NOT_FOUND');
  const workspaces = await source.listUserWorkspaces(user.sub);
  const current = workspaceId === undefined ? undefined : workspaces.find((w) => w.id === workspaceId);
  return { displayName, workspaces, currentWorkspace: current };
}

// requireSession plus the sidebar context (workspace selector, display name, role) for the page about to render.
// The current workspace comes from the :id route parameter, when the route has one.
export function sessionWithSidebar(
  deps: { now: () => Date },
  options: { keepNext?: boolean } = {},
): MiddlewareHandler<AuthEnvironment> {
  const guard = requireSession(deps, options);
  return async (c, next) => {
    let signedIn = false;
    const response = await guard(c, async () => {
      signedIn = true;
      const user = currentUser(c);
      const repo = repositoryFor(c);
      await ensureDevelopmentUser(repo, user);
      c.set('sidebar', await sidebarOf(repo, user, c.req.param('id'), c.get('t')));
      await next();
    });
    if (!signedIn) return response;
    return undefined;
  };
}

export function shellOf(c: Context<AuthEnvironment>, user: CurrentUser | null): Shell {
  return {
    sidebar: user === null ? undefined : c.get('sidebar'),
    t: c.get('t'),
    locale: c.get('locale'),
    // Where a language change returns to. After a GET the visitor is on that page, so it is the return path. After a
    // POST (a refused form) the language change returns with GET, so the home page is used instead. See returnPathOf.
    currentPath: c.req.method === 'GET' ? returnPathOf(new URL(c.req.url)) : '/',
    user,
    nonce: c.get('secureHeadersNonce'),
    analyticsToken: resolveAnalyticsToken(c.env.WEB_ANALYTICS_TOKEN),
    siteBaseUrl: resolveSiteBaseUrl(c.env.SITE_BASE_URL, c.get('appEnv')),
  };
}

// Characters browsers strip or reinterpret in URLs (control characters, backslash), which could turn
// "/<tab>/host" or "/\host" into a protocol-relative URL. Everything above ASCII is refused too: a Location
// header is a ByteString, so a character such as あ would throw (500). Percent-encoded paths are ASCII and pass.
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f-￿\\]/;

// Only same-site relative paths are kept as a post-login destination (no open redirect).
export function safeNext(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (UNSAFE_PATH_CHARS.test(value)) return undefined;
  if (!value.startsWith('/') || value.startsWith('//')) return undefined;
  return value;
}

// Query parameters that carry a credential are dropped, because a language change would copy them into a form field, a
// POST body and a redirect. The stop-contact link's token can be on any page. "state" is also a leads filter, which is a
// search condition, so it is kept.
const ANY_PAGE_CREDENTIAL_PARAMS = ['token'] as const;

// The invitation token is in the path (/invite/<token>), and a sign-in next value (/login?next=<encoded path>) can carry
// the same path (issues #182 and #184). Return targets that name it are refused.
const INVITATION_PATH = '/invite/';
// The sign-in callback runs once for a redirect from the provider, so a language change never returns there (issue #184).
const CALLBACK_PATH = '/auth/';
// Decoding stops after this many rounds. A value that is still changing after them is refused.
const MAX_DECODE_ROUNDS = 5;

// The text of a value after decoding it until it no longer changes. undefined when it cannot be decoded.
function decodedText(value: string): string | undefined {
  let current = value;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return undefined;
    }
    if (decoded === current) return current;
    current = decoded;
  }
  return undefined;
}

// The invitation path anywhere in the value, as written or decoded: a path, a next value after a redirect, a
// double-encoded path, or a path with dot segments. A value that cannot be decoded is refused as well.
function mentionsInvitation(value: string): boolean {
  if (value.includes(INVITATION_PATH)) return true;
  const decoded = decodedText(value);
  return decoded === undefined || decoded.includes(INVITATION_PATH);
}

// Whether the decoded value contains the sign-in callback path anywhere. A value that cannot be decoded counts. The
// value is not cut at ? or #: a browser resolves dot segments in the encoded text, so an encoded ? or # before
// /../auth/google/callback leaves the callback path in the redirect target (issue #184 review).
function isCallbackPath(value: string): boolean {
  const decoded = decodedText(value);
  if (decoded === undefined) return true;
  return decoded.includes(CALLBACK_PATH);
}

// The path and query string of a page, for a language change to return to. The query is kept, so a search comes back
// with the same results, except the credential parameters and any name or value that names the invitation page. A
// sign-in callback returns to the sign-in page. The path stays percent-encoded: c.req.path is decoded, and a decoded
// non-ASCII path cannot be a Location header. URLSearchParams output is ASCII.
export function returnPathOf(url: URL): string {
  if (isCallbackPath(url.pathname)) return '/login';
  if (mentionsInvitation(url.pathname)) return '/';
  const params = new URLSearchParams(url.search);
  for (const name of ANY_PAGE_CREDENTIAL_PARAMS) params.delete(name);
  for (const [name, value] of Array.from(params.entries())) {
    if (mentionsInvitation(name) || mentionsInvitation(value)) params.delete(name);
  }
  const query = params.toString();
  return query === '' ? url.pathname : `${url.pathname}?${query}`;
}

// Where a language change posted with `next` returns to. The login flow keeps `next` through safeNext, which this rule
// does not change.
export function languageReturnPath(value: string | undefined): string {
  const next = safeNext(value) ?? '/';
  if (mentionsInvitation(next)) return '/';
  if (isCallbackPath(next)) return '/login';
  return next;
}

export function callbackUrl(requestUrl: string): string {
  return new URL('/auth/google/callback', requestUrl).toString();
}
