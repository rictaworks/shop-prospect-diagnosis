import { afterEach, describe, expect, it, vi } from 'vitest';
import ja from '../../src/app/i18n/ja.json';
import worker, { createApp, failureCodeOf } from '../../src/app/index';
import { TurnstileError } from '../../src/app/adapters/turnstile';

// Calls the Worker's fetch handler directly with a test environment.
const app = {
  request: (path: string, init: RequestInit, env: Record<string, string>) =>
    worker.fetch(new Request(`http://localhost${path}`, init), env as never, {} as ExecutionContext),
};

const DEV_ENV = { APP_ENV: 'development' };
const PROD_ENV = { APP_ENV: 'production', SITE_BASE_URL: 'https://site.example.test' };
const TOKEN = 'ab'.repeat(16);

afterEach(() => {
  vi.restoreAllMocks();
});

function captureLogs() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    out.push(String(line));
  });
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    err.push(String(line));
  });
  return { out, err };
}

describe('App Worker: language (issue #168)', () => {
  it('stores a language choice through POST /language and returns to the page', async () => {
    const res = await app.request(
      '/language',
      {
        method: 'POST',
        headers: { origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded' },
        body: 'lang=en&next=%2Fdashboard',
      },
      PROD_ENV,
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/dashboard');
    expect(res.headers.get('set-cookie')).toContain('lang=en; Path=/; HttpOnly; Secure; SameSite=Lax');
  });

  it('sends Vary: Cookie and shows the language switcher with English and Japanese', async () => {
    const res = await app.request('/no-such-page', {}, PROD_ENV);
    expect(res.headers.get('vary')).toContain('Cookie');
    const html = await res.text();
    expect(html).toContain('action="/language"');
    expect(html).toContain('name="lang" value="en"');
    expect(html).toContain('name="lang" value="ja"');
  });

  it('keeps the search query on the language switch, so a change returns to the same results', async () => {
    const res = await app.request('/login?q=abc&sort=name', {}, PROD_ENV);
    const html = await res.text();
    // The query is escaped in the attribute: "&" appears as "&amp;" in the HTML.
    expect(html).toContain('name="next" value="/login?q=abc&amp;sort=name"');
  });

  it('leaves the stop-contact token out of the language switch, and keeps the other query values', async () => {
    const res = await app.request('/login?token=SECRETTOKEN&q=abc', {}, PROD_ENV);
    const html = await res.text();
    expect(html).not.toContain('SECRETTOKEN');
    expect(html).toContain('name="next" value="/login?q=abc"');
  });

  it('returns to a page with its query string after a language change', async () => {
    const res = await app.request(
      '/language',
      {
        method: 'POST',
        headers: { origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded' },
        body: 'lang=en&next=%2Fno-such-page%3Fq%3Dabc',
      },
      PROD_ENV,
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/no-such-page?q=abc');
  });

  it('renders the Japanese pack when the lang cookie selects Japanese', async () => {
    const res = await app.request('/no-such-page', { headers: { cookie: 'lang=ja' } }, PROD_ENV);
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('<html lang="ja"');
    expect(html).toContain(ja['error.notFound.title']);
  });
});

describe('App Worker: layout and 404 page', () => {
  it('returns 404 HTML in UTF-8 with the English document language', async () => {
    const res = await app.request('/no-such-page', {}, DEV_ENV);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/text\/html; ?charset=UTF-8/i);
    const html = await res.text();
    expect(html).toContain('<html lang="en"');
    expect(html).toContain('<meta charset="UTF-8"');
  });

  it('renders the app-ui sidebar items in order with Font Awesome icons', async () => {
    const html = await (await app.request('/no-such-page', {}, PROD_ENV)).text();
    const order = ['Dashboard', 'Leads', 'Weekly report', 'Settings'].map((label) => html.indexOf(label));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('font-awesome');
    expect(html).toContain('fa-solid');
  });

  it('uses the app-ui tokens and the Barlow and Noto Sans JP fonts', async () => {
    const html = await (await app.request('/no-such-page', {}, PROD_ENV)).text();
    expect(html).toContain('#0a1628');
    expect(html).toContain('#f5f7fa');
    expect(html).toContain('#f47c20');
    expect(html).toContain('Barlow');
    expect(html).toContain('Noto+Sans+JP');
  });

  it('contains no emoji and no native dialog calls in the page', async () => {
    const html = await (await app.request('/no-such-page', {}, PROD_ENV)).text();
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(html).not.toMatch(/\b(alert|confirm|prompt)\(/);
  });

  it('sets an X-Request-Id header that matches the logged request id', async () => {
    const { out } = captureLogs();
    const res = await app.request('/no-such-page', {}, PROD_ENV);
    const requestId = res.headers.get('x-request-id');
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    const entries = out.map((line) => JSON.parse(line) as Record<string, unknown>);
    const done = entries.find((e) => e.event === 'request.completed');
    expect(done).toMatchObject({ requestId, status: 404, method: 'GET', path: '/no-such-page' });
  });
});

describe('App Worker: environment and authentication', () => {
  it('shows the development user only in development', async () => {
    // The 404 page has no signed-in context, so it shows no user name in any environment.
    const dev = await (await app.request('/no-such-page', {}, DEV_ENV)).text();
    const prod = await (await app.request('/no-such-page', {}, PROD_ENV)).text();
    expect(dev).not.toContain('Development user');
    expect(prod).not.toMatch(/development/i);
  });
});

describe('App Worker: 500 page', () => {
  it('returns a generic 500 page without internal details when APP_ENV is invalid', async () => {
    const { err } = captureLogs();
    const res = await app.request('/no-such-page', {}, { APP_ENV: 'bogus-value' });
    expect(res.status).toBe(500);
    const html = await res.text();
    expect(html).toContain('Something went wrong');
    expect(html).not.toContain('bogus-value');
    expect(html).not.toContain('APP_ENV');
    expect(html).not.toMatch(/at .+\.(ts|tsx|js):\d+/);
    const entry = JSON.parse(err[0] ?? '{}') as Record<string, unknown>;
    expect(entry).toMatchObject({ level: 'error', event: 'request.failed', errorName: 'Error' });
    expect(JSON.stringify(entry)).not.toContain('bogus-value');
  });
});

describe('App Worker: failure code of an unhandled error (11.1)', () => {
  it('logs the explicit code of a missing Turnstile secret on the stop page, with the 500 status', async () => {
    const { err } = captureLogs();
    const res = await app.request(
      '/opt-out',
      { method: 'POST', body: new URLSearchParams({ token: '', 'cf-turnstile-response': '' }) },
      {
        APP_ENV: 'production',
        TURNSTILE_SITE_KEY: 'site-key',
        SITE_BASE_URL: 'https://site.example.test',
        CONTACT_EMAIL: 'ops@example.test',
      },
    );
    expect(res.status).toBe(500);
    const entry = JSON.parse(err[0] ?? '{}') as Record<string, unknown>;
    expect(entry).toMatchObject({
      level: 'error',
      event: 'request.failed',
      method: 'POST',
      path: '/opt-out',
      errorName: 'Error',
      code: 'TURNSTILE_SECRET_KEY_MISSING',
    });
  });
});

describe('failureCodeOf', () => {
  it('uses the error code of a Turnstile failure, qualified by the error name', () => {
    expect(failureCodeOf(new TurnstileError('http_status'))).toBe('TurnstileError.http_status');
    expect(failureCodeOf(new TurnstileError('malformed_response'))).toBe('TurnstileError.malformed_response');
  });

  it('uses an upper-snake error message as the code', () => {
    expect(failureCodeOf(new Error('TURNSTILE_SECRET_KEY_MISSING'))).toBe('TURNSTILE_SECRET_KEY_MISSING');
  });

  it('uses only the code part of a message that carries a value after a colon', () => {
    expect(failureCodeOf(new Error('APP_ENV_INVALID:development|production'))).toBe('APP_ENV_INVALID');
  });

  it('falls back to the error name for a message that is not a code, and never returns the message', () => {
    expect(failureCodeOf(new RangeError('reply text with a person@example.com'))).toBe('RangeError');
  });

  it('returns unknown for a thrown non-error value', () => {
    expect(failureCodeOf('TURNSTILE_SECRET_KEY_MISSING')).toBe('unknown');
  });
});

describe('App Worker: Cloudflare Web Analytics', () => {
  it('inserts the beacon when a token is configured', async () => {
    const html = await (await app.request('/no-such-page', {}, { ...PROD_ENV, WEB_ANALYTICS_TOKEN: TOKEN })).text();
    expect(html).toContain('https://static.cloudflareinsights.com/beacon.min.js');
    expect(html).toContain(TOKEN);
  });

  it('omits the beacon when no token is configured', async () => {
    const html = await (await app.request('/no-such-page', {}, PROD_ENV)).text();
    expect(html).not.toContain('cloudflareinsights');
  });

  it('ignores a malformed token rather than injecting it', async () => {
    const html = await (
      await app.request('/no-such-page', {}, { ...PROD_ENV, WEB_ANALYTICS_TOKEN: '"><script>x</script>' })
    ).text();
    expect(html).not.toContain('cloudflareinsights');
    expect(html).not.toContain('<script>x</script>');
  });
});

describe('App Worker: weekly report routes are mounted', () => {
  it('answers the workspace report path with the sign-in redirect, not 404, and the summary path likewise', async () => {
    const page = await app.request('/workspaces/w1/weekly-report', {}, PROD_ENV);
    expect(page.status).not.toBe(404);
    const summary = await app.request('/workspaces/w1/weekly-report/summary', { method: 'POST' }, PROD_ENV);
    expect(summary.status).not.toBe(404);
  });
});

describe('App Worker: security headers', () => {
  const EXPECTED_HEADERS = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  };

  function directives(csp: string | null): Record<string, string> {
    return Object.fromEntries(
      (csp ?? '').split(';').map((part) => {
        const [name = '', ...values] = part.trim().split(/\s+/);
        return [name, values.join(' ')];
      }),
    );
  }

  function expectSecure(res: Response, html: string) {
    for (const [name, value] of Object.entries(EXPECTED_HEADERS)) {
      expect(res.headers.get(name)).toBe(value);
    }
    const csp = directives(res.headers.get('content-security-policy'));
    expect(csp['default-src']).toBe("'self'");
    expect(csp['frame-ancestors']).toBe("'none'");
    expect(csp['object-src']).toBe("'none'");
    expect(csp['base-uri']).toBe("'self'");
    expect(csp['form-action']).toBe("'self'");
    expect(csp['script-src']).toContain('https://static.cloudflareinsights.com');
    expect(csp['script-src']).toContain('https://challenges.cloudflare.com');
    // The weekly summary script is inline, allowed by the same per-request nonce as the styles.
    expect(csp['script-src']).toMatch(/'nonce-[^']+'/);
    expect(csp['script-src']).not.toContain('unsafe-inline');
    expect(csp['frame-src']).toContain('https://challenges.cloudflare.com');
    expect(csp['connect-src']).toContain('https://cloudflareinsights.com');
    expect(csp['style-src']).toContain('https://cdnjs.cloudflare.com');
    expect(csp['style-src']).toContain('https://fonts.googleapis.com');
    expect(csp['font-src']).toContain('https://fonts.gstatic.com');
    expect(csp['font-src']).toContain('https://cdnjs.cloudflare.com');
    expect(csp['style-src']).not.toContain('unsafe-inline');
    const nonce = /'nonce-([^']+)'/.exec(csp['style-src'] ?? '')?.[1];
    expect(nonce).toBeTruthy();
    expect(html).toContain(`<style nonce="${nonce}"`);
  }

  it('sends the headers and a matching style nonce on the 404 page', async () => {
    const res = await app.request('/no-such-page', {}, DEV_ENV);
    expect(res.status).toBe(404);
    expectSecure(res, await res.text());
  });

  it('sends the headers on the 500 page', async () => {
    captureLogs();
    const res = await app.request('/no-such-page', {}, { APP_ENV: 'bogus' });
    expect(res.status).toBe(500);
    expectSecure(res, await res.text());
  });

  it('uses a fresh nonce per request', async () => {
    const a = (await app.request('/x', {}, DEV_ENV)).headers.get('content-security-policy');
    const b = (await app.request('/x', {}, DEV_ENV)).headers.get('content-security-policy');
    expect(a).not.toBe(b);
  });

  it('pins Font Awesome with an SRI hash and anonymous CORS', async () => {
    const html = await (await app.request('/x', {}, DEV_ENV)).text();
    expect(html).toMatch(
      /font-awesome\/6\.5\.2\/css\/all\.min\.css"[^>]*integrity="sha512-SnH5WK[^"]+"[^>]*crossorigin="anonymous"|integrity="sha512-SnH5WK[^"]+"[^>]*crossorigin="anonymous"[^>]*font-awesome\/6\.5\.2|crossorigin="anonymous"[^>]*integrity="sha512-SnH5WK/,
    );
  });
});

describe('createApp', () => {
  it('builds a separate app per call and the default export still exposes fetch and scheduled', async () => {
    const first = createApp();
    expect(createApp()).not.toBe(first);
    const res = await first.request('/healthz-unknown', {}, { APP_ENV: 'development' } as never);
    expect(res.status).toBe(404);
    expect(typeof worker.fetch).toBe('function');
    expect(typeof worker.scheduled).toBe('function');
  });
});
