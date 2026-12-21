import { afterEach, describe, expect, it, vi } from 'vitest';
import identity from '../../config/site-identity.dev.json';
import { ContactEmailError, resolveContactEmail } from '../../src/app/contact-email';
import worker from '../../src/app/index';
import { CONTACT_EMAIL, createTestDb, testEnv } from './auth/harness';

// Issue #198: the stop page shows the operator's contact address from CONTACT_EMAIL (written from operator.json).
// Production fails explicitly without a valid value; development uses config/site-identity.dev.json.

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ContactEmailError ? error.message : `other:${String(error)}`;
  }
}

function request(path: string, env: Record<string, unknown>): Promise<Response> {
  return Promise.resolve(worker.fetch(new Request(`http://localhost${path}`), env as never, {} as ExecutionContext));
}

function captureLogs(): string[] {
  const lines: string[] = [];
  const sink = (line: unknown): void => {
    lines.push(String(line));
  };
  vi.spyOn(console, 'log').mockImplementation(sink);
  vi.spyOn(console, 'error').mockImplementation(sink);
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveContactEmail (issue #198)', () => {
  it('development: unset or empty uses the development identity (example.com)', () => {
    expect(resolveContactEmail(undefined, 'development')).toBe(identity.contactEmail);
    expect(resolveContactEmail('', 'development')).toBe(identity.contactEmail);
  });

  it.each([undefined, ''])('production: %j fails explicitly with CONTACT_EMAIL_MISSING (no fallback)', (raw) => {
    expect(codeOf(() => resolveContactEmail(raw, 'production'))).toBe('CONTACT_EMAIL_MISSING');
  });

  it('returns a valid address unchanged in both environments', () => {
    expect(resolveContactEmail('help@acme.example.org', 'production')).toBe('help@acme.example.org');
    expect(resolveContactEmail('help@acme.example.org', 'development')).toBe('help@acme.example.org');
  });

  it.each([
    'no-at-sign.example.org',
    'a@b',
    ' help@acme.example.org',
    'help@acme.example.org ',
    'help@acme.example.org\n',
    'help@acme.example.org"><script>',
    'a b@acme.example.org',
    `${'a'.repeat(250)}@acme.example.org`,
  ])('refuses %j with CONTACT_EMAIL_INVALID in both environments', (raw) => {
    expect(codeOf(() => resolveContactEmail(raw, 'production'))).toBe('CONTACT_EMAIL_INVALID');
    expect(codeOf(() => resolveContactEmail(raw, 'development'))).toBe('CONTACT_EMAIL_INVALID');
  });
});

describe('stop page contact address (issue #198)', () => {
  it('production: the footer links the address from CONTACT_EMAIL and no fixed address remains', async () => {
    const res = await request('/opt-out?token=x', testEnv(createTestDb(), { CONTACT_EMAIL: 'help@acme.example.org' }));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="mailto:help@acme.example.org"');
    expect(html).toContain('>help@acme.example.org</a>');
    expect(html).not.toContain('info@rictaworks.jp');
  });

  it('development without CONTACT_EMAIL: the footer shows the development identity', async () => {
    const { CONTACT_EMAIL: _omitted, ...rest } = testEnv(createTestDb(), { APP_ENV: 'development' });
    const res = await request('/opt-out?token=x', rest);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`href="mailto:${identity.contactEmail}"`);
  });

  it('production: a missing CONTACT_EMAIL is an explicit 500 with its code and no footer address', async () => {
    const lines = captureLogs();
    const { CONTACT_EMAIL: _omitted, ...rest } = testEnv(createTestDb());
    const res = await request('/opt-out?token=x', rest);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('mailto:');
    expect(lines.join('\n')).toContain('CONTACT_EMAIL_MISSING');
  });

  it('production: an invalid CONTACT_EMAIL is an explicit 500 (no fallback to another address)', async () => {
    const lines = captureLogs();
    const res = await request('/opt-out?token=x', testEnv(createTestDb(), { CONTACT_EMAIL: 'not-an-address' }));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('info@rictaworks.jp');
    expect(lines.join('\n')).toContain('CONTACT_EMAIL_INVALID');
  });

  it('the harness default is a test address, not the operator identity', () => {
    expect(CONTACT_EMAIL).not.toContain('rictaworks');
  });
});
