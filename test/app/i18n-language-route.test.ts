import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { localeMiddleware } from '../../src/app/i18n/middleware';
import { createLanguageRoutes } from '../../src/app/routes/language';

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
});
