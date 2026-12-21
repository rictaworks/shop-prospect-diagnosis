import authConfig from '../../config/auth.json';
import type { Logger } from './logger';

// APP_ENV is set in wrangler.toml ([vars]) and overridden by .dev.vars in local development.
export const APP_ENVS = ['development', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export type Bindings = {
  DB: D1Database;
  APP_ENV: string;
  // Cloudflare Web Analytics token (public beacon token). Optional; no snippet when absent.
  WEB_ANALYTICS_TOKEN?: string;
  // Development only (owner | rep): which fixed development user is signed in. Ignored unless APP_ENV=development.
  DEV_AUTH_AS?: string;
  // Public origin of the app (https://...), used to build the stop-page URL put into contact messages.
  // Required in production. In development it may be left out and the request origin is used.
  APP_BASE_URL?: string;
  // Public origin of the static site (https://...), the base of the footer links to it. Required in production;
  // in development it may be left out and config/site.json devBaseUrl is used.
  SITE_BASE_URL?: string;
  // Contact address shown on the stop page (issue #198). Required in production; written into wrangler.deploy.toml from
  // siteContactEmail in operator.json. In development it may be left out and config/site-identity.dev.json is used.
  CONTACT_EMAIL?: string;
};

// displayNameKey is an i18n key and is set only for the fixed development users.
import type { SidebarInfo } from './views/layout';
import type { LocaleVariables } from './i18n/middleware';

export type CurrentUser = { sub: string; isDevelopment: boolean; displayNameKey?: string };

export type AppVariables = LocaleVariables & {
  requestId: string;
  log: Logger;
  appEnv: AppEnv;
  user: CurrentUser | null;
  // Set by sessionWithSidebar for signed-in pages.
  sidebar?: SidebarInfo;
  // Set by the secureHeaders middleware; used as the nonce of the inline stylesheet.
  secureHeadersNonce?: string;
};

export type AppEnvironment = { Bindings: Bindings; Variables: AppVariables };

// Fails explicitly on an unknown value. There is no fallback to another environment.
export function resolveAppEnv(raw: string | undefined): AppEnv {
  const found = APP_ENVS.find((value) => value === raw);
  if (found === undefined) {
    throw new Error(`APP_ENV_INVALID:${APP_ENVS.join('|')}`);
  }
  return found;
}

export const DEV_AUTH_ROLES = ['owner', 'rep'] as const;
export type DevAuthRole = (typeof DEV_AUTH_ROLES)[number];

// The only place DEV_AUTH_AS is read and validated. Unset or empty means owner; an unknown value fails explicitly.
export function resolveDevAuthAs(raw: string | undefined): DevAuthRole {
  if (raw === undefined || raw === '') return 'owner';
  const found = DEV_AUTH_ROLES.find((value) => value === raw);
  if (found === undefined) {
    throw new Error(`DEV_AUTH_AS_INVALID:${DEV_AUTH_ROLES.join('|')}`);
  }
  return found;
}

// Development is authenticated as one of two fixed local users (owner by default, rep via DEV_AUTH_AS) so pages can be tested.
// Production has no user until sign-in is implemented, and DEV_AUTH_AS is never read there.
export function resolveCurrentUser(appEnv: AppEnv, devAuthAs?: string): CurrentUser | null {
  if (appEnv !== 'development') return null;
  const fixed = authConfig.devUsers[resolveDevAuthAs(devAuthAs)];
  return { sub: fixed.sub, isDevelopment: true, displayNameKey: fixed.nameKey };
}

const ANALYTICS_TOKEN = /^[0-9a-f]{32}$/;

// Rejects anything that is not a token-shaped value, so nothing unexpected is injected into HTML.
export function resolveAnalyticsToken(raw: string | undefined): string | undefined {
  return raw !== undefined && ANALYTICS_TOKEN.test(raw) ? raw : undefined;
}
