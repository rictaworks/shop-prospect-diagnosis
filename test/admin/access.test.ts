import { beforeAll, describe, expect, it } from 'vitest';
import { AccessError, AccessVerifier, isDevelopmentEnv, parseAccessConfig } from '../../src/admin/access';

const TEAM = 'https://example-team.cloudflareaccess.com';
const AUD = 'test-application-aud';
const CONFIG = parseAccessConfig({ CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD });
const KID = 'kid-1';
const enc = new TextEncoder();

let keyPair: CryptoKeyPair;
let publicJwk: JsonWebKey;

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (const byte of view) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function validPayload(): Record<string, unknown> {
  return { iss: TEAM, aud: [AUD], exp: nowSeconds() + 300, iat: nowSeconds(), sub: 'subject-1' };
}

async function signToken(
  payload: Record<string, unknown>,
  options: { kid?: string; alg?: string; key?: CryptoKey } = {},
): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ alg: options.alg ?? 'RS256', kid: options.kid ?? KID })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    options.key ?? keyPair.privateKey,
    enc.encode(`${header}.${body}`),
  );
  return `${header}.${body}.${b64url(signature)}`;
}

function certsFetcher(keys: readonly unknown[] = [{ ...publicJwk, kid: KID, alg: 'RS256', use: 'sig' }]) {
  return async (url: string): Promise<Response> => {
    if (url !== `${TEAM}/cdn-cgi/access/certs`) throw new Error('unexpected_url');
    return new Response(JSON.stringify({ keys }), { status: 200 });
  };
}

async function expectAccessError(promise: Promise<unknown>, code: string, status: number): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AccessError);
  expect((error as AccessError).code).toBe(code);
  expect((error as AccessError).status).toBe(status);
}

beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
});

describe('parseAccessConfig', () => {
  it('accepts an https team origin and a non-empty audience', () => {
    expect(CONFIG).toEqual({ teamDomain: TEAM, aud: AUD });
  });

  it.each([
    ['missing team domain', { CF_ACCESS_AUD: AUD }],
    ['http scheme', { CF_ACCESS_TEAM_DOMAIN: 'http://example-team.cloudflareaccess.com', CF_ACCESS_AUD: AUD }],
    ['trailing slash', { CF_ACCESS_TEAM_DOMAIN: `${TEAM}/`, CF_ACCESS_AUD: AUD }],
    ['path segment', { CF_ACCESS_TEAM_DOMAIN: `${TEAM}/cdn-cgi`, CF_ACCESS_AUD: AUD }],
    ['missing audience', { CF_ACCESS_TEAM_DOMAIN: TEAM }],
    ['blank audience', { CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: '  ' }],
  ])('rejects %s with a configuration error', (_label, env) => {
    expect(() => parseAccessConfig(env)).toThrow(AccessError);
    try {
      parseAccessConfig(env);
    } catch (error) {
      expect((error as AccessError).code).toBe('access_config_invalid');
      expect((error as AccessError).status).toBe(500);
    }
  });
});

describe('AccessVerifier', () => {
  it('rejects a request without the assertion header with 401', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    await expectAccessError(verifier.verify(undefined), 'access_token_missing', 401);
    await expectAccessError(verifier.verify(''), 'access_token_missing', 401);
  });

  it('rejects a token that is not three segments with 403', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    await expectAccessError(verifier.verify('abc.def'), 'access_token_invalid', 403);
  });

  it('rejects a token signed with a non-RS256 algorithm', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken(validPayload(), { alg: 'HS256' });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects a token whose kid is not in the team certificates', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken(validPayload(), { kid: 'unknown-kid' });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects a token with a bad signature', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken(validPayload());
    const [header, , signature] = token.split('.');
    const forgedBody = b64url(enc.encode(JSON.stringify({ ...validPayload(), sub: 'someone-else' })));
    await expectAccessError(verifier.verify(`${header}.${forgedBody}.${signature}`), 'access_token_invalid', 403);
  });

  it('rejects a token signed by a different key', async () => {
    const other = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken(validPayload(), { key: other.privateKey });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects an issuer that differs from CF_ACCESS_TEAM_DOMAIN', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken({ ...validPayload(), iss: 'https://other-team.cloudflareaccess.com' });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects an audience that differs from CF_ACCESS_AUD', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken({ ...validPayload(), aud: ['another-application'] });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects an expired token', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken({ ...validPayload(), exp: nowSeconds() - 1 });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects a token that is not yet valid (nbf in the future)', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken({ ...validPayload(), nbf: nowSeconds() + 300 });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects a token whose nbf is not a number', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken({ ...validPayload(), nbf: 'soon' });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('rejects alg none', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken(validPayload(), { alg: 'none' });
    await expectAccessError(verifier.verify(token), 'access_token_invalid', 403);
  });

  it('accepts a valid token for the configured team and audience', async () => {
    const verifier = new AccessVerifier(CONFIG, certsFetcher());
    const token = await signToken(validPayload());
    await expect(verifier.verify(token)).resolves.toBeUndefined();
  });

  it('fails with 503 when the certificates cannot be fetched, without a fallback', async () => {
    const failing = async (): Promise<Response> => {
      throw new Error('network_down');
    };
    const verifier = new AccessVerifier(CONFIG, failing);
    const token = await signToken(validPayload());
    await expectAccessError(verifier.verify(token), 'access_certs_unavailable', 503);
  });

  it('fails with 503 when the certificate endpoint returns an error status', async () => {
    const verifier = new AccessVerifier(CONFIG, async () => new Response('', { status: 500 }));
    const token = await signToken(validPayload());
    await expectAccessError(verifier.verify(token), 'access_certs_unavailable', 503);
  });
});

describe('isDevelopmentEnv', () => {
  it('is true only for APP_ENV=development', () => {
    expect(isDevelopmentEnv({ APP_ENV: 'development' })).toBe(true);
    expect(isDevelopmentEnv({ APP_ENV: 'production' })).toBe(false);
    expect(isDevelopmentEnv({ APP_ENV: 'Development' })).toBe(false);
    expect(isDevelopmentEnv({})).toBe(false);
  });
});
