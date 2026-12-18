import { describe, expect, it } from 'vitest';
import { returnPathOf } from '../../src/app/routes/shared';

// The return path of a language change: the path and query of the page, without the stop-contact token (issue #177).
describe('returnPathOf (issue #177)', () => {
  it('returns the bare path when there is no query', () => {
    expect(returnPathOf(new URL('http://localhost/leads'))).toBe('/leads');
  });

  it('keeps the query values of a search', () => {
    expect(returnPathOf(new URL('http://localhost/leads?q=abc&sort=name'))).toBe('/leads?q=abc&sort=name');
  });

  it('drops the token, and returns the bare path when the token was the only query value', () => {
    expect(returnPathOf(new URL('http://localhost/opt-out?token=abcdef'))).toBe('/opt-out');
    expect(returnPathOf(new URL('http://localhost/opt-out?token=abcdef&token=xyz'))).toBe('/opt-out');
  });

  it('drops the OAuth code and state on the callback pages, and keeps a state filter elsewhere', () => {
    expect(returnPathOf(new URL('http://localhost/auth/google/callback?code=SECRETCODE&state=SECRETSTATE'))).toBe(
      '/auth/google/callback',
    );
    // The leads list filters by "state"; that is a search condition, not a credential.
    expect(returnPathOf(new URL('http://localhost/leads?state=open&q=abc'))).toBe('/leads?state=open&q=abc');
  });

  it('keeps the path percent-encoded and the query ASCII', () => {
    const path = returnPathOf(new URL('http://localhost/a%20b?q=%E3%81%82'));
    expect(path).toBe('/a%20b?q=%E3%81%82');
    expect([...path].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
  });
});
