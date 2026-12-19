import { describe, expect, it } from 'vitest';
import { languageReturnPath, returnPathOf } from '../../src/app/routes/shared';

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
      '/login',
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

// Issue #182: an invitation token is in the path (/invite/<token>), so a language change never returns to that page.
describe('returnPathOf and languageReturnPath: invitation pages (issue #182)', () => {
  it('returns the home page for an invitation page, whatever its query', () => {
    expect(returnPathOf(new URL('http://localhost/invite/SECRETTOKEN'))).toBe('/');
    expect(returnPathOf(new URL('http://localhost/invite/SECRETTOKEN?q=abc'))).toBe('/');
  });

  it('refuses an invitation path written with percent-encoded letters', () => {
    expect(returnPathOf(new URL('http://localhost/%69nvite/SECRETTOKEN'))).toBe('/');
  });

  it('refuses an invitation path in the next value of a language change', () => {
    expect(languageReturnPath('/invite/SECRETTOKEN')).toBe('/');
    expect(languageReturnPath('/invite/SECRETTOKEN?q=abc')).toBe('/');
    expect(languageReturnPath('/%69nvite/SECRETTOKEN')).toBe('/');
  });

  it('keeps every other return path, and uses the home page when next is missing or unsafe', () => {
    expect(languageReturnPath('/leads?q=abc')).toBe('/leads?q=abc');
    expect(languageReturnPath(undefined)).toBe('/');
    expect(languageReturnPath('//evil.example/invite/x')).toBe('/');
  });
});

// Issue #184: the invitation token can also arrive through the sign-in page's next query value (/login?next=<encoded path>),
// and a sign-in callback is never a return destination (a language change would run it again).
describe('returnPathOf and languageReturnPath: login next and callback (issue #184)', () => {
  it('drops a next value that carries the invitation path, at any depth of encoding', () => {
    expect(returnPathOf(new URL('http://localhost/login?next=%2Finvite%2FSECRETTOKEN'))).toBe('/login');
    expect(returnPathOf(new URL('http://localhost/login?next=%252Finvite%252FSECRETTOKEN&q=abc'))).toBe('/login?q=abc');
  });

  it('keeps a next value that does not carry the invitation path', () => {
    expect(returnPathOf(new URL('http://localhost/login?next=%2Fleads%3Fq%3Dabc'))).toBe(
      '/login?next=%2Fleads%3Fq%3Dabc',
    );
  });

  it('refuses an invitation path in the next value of a language change, however it is written', () => {
    expect(languageReturnPath('/login?next=%2Finvite%2FSECRETTOKEN')).toBe('/');
    expect(languageReturnPath('/login?next=%252Finvite%252FSECRETTOKEN')).toBe('/');
    expect(languageReturnPath('/foo/../invite/SECRETTOKEN')).toBe('/');
    expect(languageReturnPath('/%2e%2e/invite/SECRETTOKEN')).toBe('/');
  });

  it('returns a language change from a sign-in callback to the sign-in page', () => {
    expect(returnPathOf(new URL('http://localhost/auth/google/callback?error=access_denied'))).toBe('/login');
    expect(languageReturnPath('/auth/google/callback?error=access_denied')).toBe('/login');
    expect(languageReturnPath('/%61uth/google/callback?error=access_denied')).toBe('/login');
  });

  it('returns a callback path that hides a ? or # before dot segments to the sign-in page', () => {
    expect(languageReturnPath('/x%3F/../auth/google/callback')).toBe('/login');
    expect(languageReturnPath('/x%23/../auth/google/callback')).toBe('/login');
    expect(languageReturnPath('/x%253F/../auth/google/callback')).toBe('/login');
  });

  it('drops a query name that carries the invitation path', () => {
    expect(returnPathOf(new URL('http://localhost/login?%2Finvite%2FSECRETTOKEN=1&q=abc'))).toBe('/login?q=abc');
  });
});
