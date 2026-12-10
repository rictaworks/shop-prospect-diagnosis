import type { Logger } from './logger';

// APP_ENV is set in wrangler.toml ([vars]) and overridden by .dev.vars in local development.
export const APP_ENVS = ['development', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export type Bindings = {
  DB: D1Database;
  APP_ENV: string;
  // Cloudflare Web Analytics token (public beacon token). Optional; no snippet when absent.
  WEB_ANALYTICS_TOKEN?: string;
};

export type CurrentUser = { sub: string; isDevelopment: boolean };

export type AppVariables = {
  requestId: string;
  log: Logger;
  appEnv: AppEnv;
  user: CurrentUser | null;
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

// Development is authenticated as a fixed local user so pages can be tested.
// Production has no user until sign-in is implemented, and no developer shortcut exists there.
export function resolveCurrentUser(appEnv: AppEnv): CurrentUser | null {
  if (appEnv === 'development') {
    return { sub: 'development-user', isDevelopment: true };
  }
  return null;
}

const ANALYTICS_TOKEN = /^[0-9a-f]{32}$/;

// Rejects anything that is not a token-shaped value, so nothing unexpected is injected into HTML.
export function resolveAnalyticsToken(raw: string | undefined): string | undefined {
  return raw !== undefined && ANALYTICS_TOKEN.test(raw) ? raw : undefined;
}
