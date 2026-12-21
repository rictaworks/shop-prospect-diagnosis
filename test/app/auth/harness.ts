import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Hono } from 'hono';
import type { D1Like, D1Statement } from '../../../src/app/adapters/d1/database';
import type { AppEnvironment } from '../../../src/app/env';
import { requestLogger } from '../../../src/app/logger';
import { localeMiddleware } from '../../../src/app/i18n/middleware';
import { type AuthDeps, createAuthRoutes } from '../../../src/app/routes/auth';
import { createInviteRoutes } from '../../../src/app/routes/invite';
import { createSettingsRoutes } from '../../../src/app/routes/settings';
import { createWorkspaceRoutes } from '../../../src/app/routes/workspace';

// Shared test harness for the auth tests. Nothing here calls Google or Cloudflare:
// every outbound request goes through the fetch mock, which throws on unknown URLs.

const ROOT = resolve(__dirname, '../../..');
export const MIGRATION_FILES = [
  '0001_init.sql',
  '0002_meeting_next_on.sql',
  '0003_notifications.sql',
  '0004_invitations.sql',
  '0005_notifications_recipient_unique.sql',
  '0006_banned_phrases.sql',
  '0007_weekly_retroactive.sql',
  '0008_reply_manual_classification.sql',
  '0009_draft_ai_body.sql',

  '0010_workspace_store_profiles.sql', '0011_lead_state_history.sql',
  '0012_revoked_sessions.sql',
];

export const SESSION_COOKIE = '__Host-sp_session';
export const SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789';
export const GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
export const GOOGLE_CLIENT_SECRET = 'test-client-secret';
export const TURNSTILE_SITE_KEY = 'test-turnstile-site-key';
export const TURNSTILE_SECRET_KEY = 'test-turnstile-secret-key';
export const ORIGIN = 'http://localhost';
export const SITE_BASE_URL = 'https://site.example.test';
export const CONTACT_EMAIL = 'ops@example.test';

export function createTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const name of MIGRATION_FILES) {
    db.exec(readFileSync(resolve(ROOT, 'migrations', name), 'utf8'));
  }
  return db;
}

// In-memory SQLite exposed through the D1 statement shape (same pattern as the adapter tests).
export function d1Over(db: DatabaseSync): D1Like {
  return {
    prepare(sql: string): D1Statement {
      const stmt = db.prepare(sql);
      let bound: SQLInputValue[] = [];
      const statement: D1Statement = {
        bind(...values: unknown[]) {
          bound = values as SQLInputValue[];
          return statement;
        },
        async first<T>() {
          return (stmt.get(...bound) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: stmt.all(...bound) as T[] };
        },
        async run() {
          // The D1 result shape: the number of changed rows is in meta.changes.
          return { success: true, meta: { changes: Number(stmt.run(...bound).changes) } };
        },
      };
      return statement;
    },
    async batch(statements: D1Statement[]) {
      const out: unknown[] = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

export type TestEnv = Record<string, unknown>;

export function testEnv(db: DatabaseSync, overrides: Partial<Record<string, string>> = {}): TestEnv {
  return {
    APP_ENV: 'production',
    DB: d1Over(db),
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    SESSION_SECRET,
    TURNSTILE_SITE_KEY,
    TURNSTILE_SECRET_KEY,
    SITE_BASE_URL,
    CONTACT_EMAIL,
    ...overrides,
  };
}

export function createTestApp(deps: AuthDeps): Hono<AppEnvironment> {
  const app = new Hono<AppEnvironment>();
  app.use('*', requestLogger());
  app.use('*', localeMiddleware);
  app.route('/', createAuthRoutes(deps));
  app.route('/', createWorkspaceRoutes(deps));
  app.route('/', createInviteRoutes(deps));
  app.route('/', createSettingsRoutes(deps));
  return app;
}

// Form POST with the same-origin header a browser sends. Pass origin to simulate a cross-site request.
export async function postForm(
  app: Hono<AppEnvironment>,
  env: TestEnv,
  path: string,
  form: Record<string, string>,
  options: { cookie?: string; origin?: string | null } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.cookie !== undefined) headers.cookie = options.cookie;
  return await app.request(path, { method: 'POST', headers, body: new URLSearchParams(form).toString() }, env);
}

export async function getPage(
  app: Hono<AppEnvironment>,
  env: TestEnv,
  path: string,
  cookie?: string,
): Promise<Response> {
  return await app.request(path, cookie === undefined ? {} : { headers: { cookie } }, env);
}

export function cookieFrom(res: Response, name?: string): string {
  const pairs = res.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .filter((pair) => pair.length > 0);
  if (name === undefined) return pairs.join('; ');
  return pairs.find((pair) => pair.startsWith(`${name}=`)) ?? '';
}

export function setCookieLines(res: Response): string[] {
  return res.headers.getSetCookie();
}

export function cookieValue(pair: string): string {
  const index = pair.indexOf('=');
  return index < 0 ? '' : pair.slice(index + 1);
}

export function decodePayload(token: string): Record<string, unknown> {
  const body = token.split('.')[0] ?? '';
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
}

// --- Google and Turnstile mock ---

export type GoogleMock = {
  fetch: typeof fetch;
  calls: { url: string; method: string; body: string }[];
  setNonce(nonce: string): void;
  setChallenge(challenge: string): void;
  setClaims(claims: Record<string, unknown>): void;
  setTurnstileSuccess(success: boolean): void;
};

const ISSUER = 'https://accounts.google.com';

export async function createGoogleKeys(): Promise<{ privateKey: CryptoKey; jwks: { keys: JsonWebKey[] } }> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return {
    privateKey: pair.privateKey,
    jwks: { keys: [{ ...jwk, kid: 'test-kid', alg: 'RS256', use: 'sig' } as JsonWebKey] },
  };
}

export function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export async function signIdToken(
  privateKey: CryptoKey,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: 'test-kid', typ: 'JWT' },
): Promise<string> {
  const signingInput = `${base64UrlJson(header)}.${base64UrlJson(claims)}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${Buffer.from(signature).toString('base64url')}`;
}

// exp is far in the future so route tests can move the injected clock forward without the ID token expiring.
// Expiry itself is covered by the oauth unit tests with explicit values.
export function defaultClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: ISSUER,
    aud: GOOGLE_CLIENT_ID,
    sub: 'google-sub-001',
    name: 'Test Person',
    email: 'person@example.invalid',
    iat: 1_800_000_000,
    exp: 4_102_444_800,
    nonce: 'placeholder',
    ...overrides,
  };
}

// Mocks Google (JWKS, token endpoint) and Turnstile siteverify. Records every call.
export function createGoogleMock(privateKey: CryptoKey, jwks: unknown): GoogleMock {
  const calls: GoogleMock['calls'] = [];
  let nonce = '';
  let challenge = '';
  let claims: Record<string, unknown> = {};
  let turnstileSuccess = true;

  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, method, body });

    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return Response.json(jwks);
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(body);
      const verifier = form.get('code_verifier') ?? '';
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      const computed = Buffer.from(digest).toString('base64url');
      if (computed !== challenge || form.get('client_secret') !== GOOGLE_CLIENT_SECRET) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      const idToken = await signIdToken(privateKey, { ...defaultClaims(claims), nonce });
      return Response.json({ id_token: idToken, token_type: 'Bearer' });
    }
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      return Response.json({ success: turnstileSuccess });
    }
    throw new Error(`unexpected outbound request in test: ${method} ${url}`);
  };

  return {
    fetch: handler as typeof fetch,
    calls,
    setNonce: (value) => {
      nonce = value;
    },
    setChallenge: (value) => {
      challenge = value;
    },
    setClaims: (value) => {
      claims = value;
    },
    setTurnstileSuccess: (value) => {
      turnstileSuccess = value;
    },
  };
}

// Runs the real login flow against the mock and returns the session cookie pair.
export async function loginAs(
  app: Hono<AppEnvironment>,
  env: TestEnv,
  mock: GoogleMock,
  sub: string,
  name = 'Test Person',
  next?: string,
): Promise<string> {
  const start = await app.request(next === undefined ? '/auth/google' : `/auth/google?next=${encodeURIComponent(next)}`, {}, env);
  const location = new URL(start.headers.get('location') ?? '');
  mock.setNonce(location.searchParams.get('nonce') ?? '');
  mock.setChallenge(location.searchParams.get('code_challenge') ?? '');
  mock.setClaims({ sub, name, aud: GOOGLE_CLIENT_ID });
  const oauthCookie = cookieFrom(start);
  const state = location.searchParams.get('state') ?? '';
  const callback = await app.request(
    `/auth/google/callback?code=authcode&state=${encodeURIComponent(state)}`,
    { headers: { cookie: oauthCookie } },
    env,
  );
  return cookieFrom(callback, SESSION_COOKIE);
}
