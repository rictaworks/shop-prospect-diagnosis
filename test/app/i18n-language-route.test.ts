import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { localeMiddleware } from '../../src/app/i18n/middleware';
import { createLanguageRoutes } from '../../src/app/routes/language';
import { translatorFor } from '../../src/app/i18n/packs';
import { shellOf } from '../../src/app/routes/shared';

const ORIGIN = 'http://localhost';

function buildApp() {
  const app = new Hono();
  app.use('*', localeMiddleware);
  app.route('/', createLanguageRoutes({ supported: ['en', 'ja'] }));
  return app;
}

// origin null sends no Origin header at all (undefined would select the default below).
function post(form: Record<string, string>, origin: string | null = ORIGIN) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (origin !== null) headers.origin = origin;
  return buildApp().request(`${ORIGIN}/language`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(form).toString(),
  });
}

describe('POST /language', () => {
  it('stores the chosen language in the lang cookie and returns to the page', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/workspaces');
    expect(response.headers.get('set-cookie')).toBe(
      'lang=ja; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000',
    );
  });

  it('refuses a language the app does not support with 400 and sets no cookie', async () => {
    const response = await post({ lang: 'fr', next: '/workspaces' });
    expect(response.status).toBe(400);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('refuses a request without a language with 400', async () => {
    const response = await post({ next: '/workspaces' });
    expect(response.status).toBe(400);
  });

  it('refuses a cross-origin request with 403 and sets no cookie', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces' }, 'https://evil.example');
    expect(response.status).toBe(403);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('refuses a request with no Origin header with 403', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces' }, null);
    expect(response.status).toBe(403);
  });

  it('never returns a language change to an invitation page, where the token is in the path (issue #182)', async () => {
    const response = await post({ lang: 'ja', next: '/invite/SECRETTOKEN?q=abc' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
  });

  it('never returns a language change to an invitation page reached through the sign-in next value (issue #184)', async () => {
    const response = await post({ lang: 'ja', next: '/login?next=%2Finvite%2FSECRETTOKEN' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
  });

  it('returns a language change from a sign-in callback to the sign-in page (issue #184)', async () => {
    const response = await post({ lang: 'ja', next: '/auth/google/callback?error=access_denied' });
    expect(response.headers.get('location')).toBe('/login');
  });

  it('returns to the home page when next is missing', async () => {
    const response = await post({ lang: 'ja' });
    expect(response.headers.get('location')).toBe('/');
  });

  it('never redirects off-site through next', async () => {
    for (const next of ['//evil.example/x', 'https://evil.example/', '/\\evil.example', 'javascript:alert(1)']) {
      const response = await post({ lang: 'ja', next });
      expect(response.headers.get('location'), next).toBe('/');
    }
  });

  it('refuses a next value with a control character, even after form decoding', async () => {
    for (const next of ['/\t/evil.example', '/\r\n/evil.example']) {
      const response = await post({ lang: 'ja', next });
      expect(response.headers.get('location'), JSON.stringify(next)).toBe('/');
    }
  });

  it('refuses a next value with a non-ASCII character instead of failing the redirect', async () => {
    const response = await post({ lang: 'ja', next: '/あ' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
  });

  it('keeps an encoded non-ASCII path, which is how the switcher sends the current path', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces/%E3%81%82/leads' });
    expect(response.headers.get('location')).toBe('/workspaces/%E3%81%82/leads');
  });

  it('refuses an Origin of "null" with 403', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces' }, 'null');
    expect(response.status).toBe(403);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('refuses an Origin that differs only by scheme or port with 403', async () => {
    for (const origin of ['https://localhost', 'http://localhost:8443']) {
      const response = await post({ lang: 'ja', next: '/workspaces' }, origin);
      expect(response.status, origin).toBe(403);
    }
  });

  it('marks the response as varying by the Cookie header', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces' });
    expect(response.headers.get('vary')).toContain('Cookie');
  });

  it('returns a stop-page language change to the stop page with its well-formed token, and is not cached (issue #186)', async () => {
    const response = await post({ lang: 'ja', next: '/opt-out', token: 'abcdefghijklmnopqrstuv' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/opt-out?token=abcdefghijklmnopqrstuv');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('drops a malformed stop-page token from the return path (issue #186)', async () => {
    const response = await post({ lang: 'ja', next: '/opt-out', token: 'x=y' });
    expect(response.headers.get('location')).toBe('/opt-out');
  });

  it('ignores a token sent with any other return path (issue #186)', async () => {
    const response = await post({ lang: 'ja', next: '/workspaces', token: 'abcdefghijklmnopqrstuv' });
    expect(response.headers.get('location')).toBe('/workspaces');
  });
});

describe('shellOf: where a language change returns to', () => {
  function contextFor(method: string, url: string) {
    const values: Record<string, unknown> = {
      t: translatorFor('en'),
      locale: 'en',
      appEnv: 'production',
      secureHeadersNonce: 'nonce',
    };
    return {
      req: { method, url },
      env: { SITE_BASE_URL: 'https://site.example.test' },
      get: (key: string) => values[key],
    } as never;
  }

  it('keeps the encoded path and the search query of a GET page (issue #177)', () => {
    const shell = shellOf(contextFor('GET', 'http://localhost/workspaces/%E3%81%82/leads?status=new'), null);
    expect(shell.currentPath).toBe('/workspaces/%E3%81%82/leads?status=new');
  });

  it('does not return a language change to the invitation page reached through the login next value (issue #184)', () => {
    const shell = shellOf(contextFor('GET', 'http://localhost/login?next=%2Finvite%2FSECRETTOKEN'), null);
    expect(shell.currentPath).toBe('/login');
  });

  it('does not return a language change to an invitation page (issue #182)', () => {
    const shell = shellOf(contextFor('GET', 'http://localhost/invite/SECRETTOKEN?q=abc'), null);
    expect(shell.currentPath).toBe('/');
  });

  it('returns to the home page after a POST, because the language change is sent with GET', () => {
    const shell = shellOf(contextFor('POST', 'http://localhost/invite/abc/accept'), null);
    expect(shell.currentPath).toBe('/');
  });
});
