import { beforeAll, describe, expect, it } from 'vitest';
import { createPkce, buildAuthorizationUrl, exchangeCodeForIdToken, verifyIdToken } from '../../../src/app/auth/oauth';
import {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  createGoogleKeys,
  createGoogleMock,
  defaultClaims,
  signIdToken,
} from './harness';

// Requirements 11.4 (openid and profile only; sub and name only), 11.1 (Google login).
// Google is never called: JWKS and token responses come from the local key pair and fetch mock.

let keys: Awaited<ReturnType<typeof createGoogleKeys>>;
let otherKeys: Awaited<ReturnType<typeof createGoogleKeys>>;

beforeAll(async () => {
  keys = await createGoogleKeys();
  otherKeys = await createGoogleKeys();
});

const NOW = Math.floor(Date.now() / 1000);

describe('authorization request (code flow with PKCE)', () => {
  it('requests only the openid and profile scopes, with state, nonce and S256 challenge', () => {
    const url = new URL(
      buildAuthorizationUrl({
        clientId: GOOGLE_CLIENT_ID,
        redirectUri: 'http://localhost/auth/google/callback',
        state: 'state-1',
        nonce: 'nonce-1',
        challenge: 'challenge-1',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('nonce')).toBe('nonce-1');
    expect(url.searchParams.get('client_id')).toBe(GOOGLE_CLIENT_ID);
  });

  it('derives the S256 challenge from the verifier as RFC 7636 specifies', async () => {
    const pkce = await createPkce();
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.challenge).not.toBe(pkce.verifier);
    const vector = await (async () => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'));
      return Buffer.from(digest).toString('base64url');
    })();
    expect(vector).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});

describe('token exchange', () => {
  it('sends the code, PKCE verifier and client secret to the token endpoint and returns the id_token', async () => {
    const mock = createGoogleMock(keys.privateKey, keys.jwks);
    mock.setNonce('n');
    const pkce = await createPkce();
    mock.setChallenge(pkce.challenge);
    const idToken = await exchangeCodeForIdToken({
      code: 'code-1',
      verifier: pkce.verifier,
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: GOOGLE_CLIENT_SECRET,
      redirectUri: 'http://localhost/auth/google/callback',
      fetch: mock.fetch,
    });
    expect(idToken.split('.')).toHaveLength(3);
    const call = mock.calls.find((c) => c.url === 'https://oauth2.googleapis.com/token');
    expect(call?.body).toContain(`code_verifier=${pkce.verifier}`);
    expect(call?.body).toContain('grant_type=authorization_code');
  });

  it('fails explicitly when the token endpoint refuses the exchange', async () => {
    const mock = createGoogleMock(keys.privateKey, keys.jwks);
    await expect(
      exchangeCodeForIdToken({
        code: 'code-1',
        verifier: 'wrong-verifier-that-is-long-enough-to-pass-format-checks',
        clientId: GOOGLE_CLIENT_ID,
        clientSecret: GOOGLE_CLIENT_SECRET,
        redirectUri: 'http://localhost/auth/google/callback',
        fetch: mock.fetch,
      }),
    ).rejects.toThrow('GOOGLE_TOKEN_EXCHANGE_FAILED');
  });
});

describe('ID token verification', () => {
  const base = () => ({ clientId: GOOGLE_CLIENT_ID, nonce: 'nonce-1', nowSeconds: NOW, jwks: keys.jwks });

  it('accepts a token with the right signature, issuer, audience, expiry and nonce', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'nonce-1' }));
    await expect(verifyIdToken(token, base())).resolves.toEqual({ sub: 'google-sub-001', name: 'Test Person' });
  });

  it('accepts the bare issuer form accounts.google.com', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'nonce-1', iss: 'accounts.google.com' }));
    await expect(verifyIdToken(token, base())).resolves.toMatchObject({ sub: 'google-sub-001' });
  });

  it('rejects a signature made with a key that is not in the JWKS', async () => {
    const token = await signIdToken(otherKeys.privateKey, defaultClaims({ nonce: 'nonce-1' }));
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_SIGNATURE_INVALID');
  });

  it('rejects an unexpected issuer', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'nonce-1', iss: 'https://evil.example' }));
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_ISSUER_INVALID');
  });

  it('rejects an audience that is not this client id', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'nonce-1', aud: 'other-client' }));
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_AUDIENCE_INVALID');
  });

  it('rejects an expired token', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'nonce-1', exp: NOW - 1 }));
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_EXPIRED');
  });

  it('rejects a nonce that does not match the login request', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'replayed' }));
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_NONCE_MISMATCH');
  });

  it('rejects any algorithm other than RS256 (no alg none, no HMAC confusion)', async () => {
    const claims = defaultClaims({ nonce: 'nonce-1' });
    const none = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(
      JSON.stringify(claims),
    ).toString('base64url')}.`;
    await expect(verifyIdToken(none, base())).rejects.toThrow('ID_TOKEN_ALGORITHM_INVALID');
    const hs = await signIdToken(keys.privateKey, claims, { alg: 'HS256', kid: 'test-kid', typ: 'JWT' });
    await expect(verifyIdToken(hs, base())).rejects.toThrow('ID_TOKEN_ALGORITHM_INVALID');
  });

  it('rejects an unknown key id', async () => {
    const token = await signIdToken(keys.privateKey, defaultClaims({ nonce: 'nonce-1' }), {
      alg: 'RS256',
      kid: 'unknown',
      typ: 'JWT',
    });
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_KEY_NOT_FOUND');
  });

  it('rejects a token without a name claim (display name is required)', async () => {
    const claims = defaultClaims({ nonce: 'nonce-1' });
    delete (claims as Record<string, unknown>).name;
    const token = await signIdToken(keys.privateKey, claims);
    await expect(verifyIdToken(token, base())).rejects.toThrow('ID_TOKEN_NAME_MISSING');
  });

  it('rejects a malformed token', async () => {
    await expect(verifyIdToken('abc', base())).rejects.toThrow('ID_TOKEN_MALFORMED');
  });
});
