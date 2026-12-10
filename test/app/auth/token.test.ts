import { describe, expect, it } from 'vitest';
import { openToken, sealToken } from '../../../src/app/auth/token';
import { randomToken, sha256Hex } from '../../../src/app/auth/crypto';
import { SESSION_SECRET } from './harness';

// Requirements 11.1 (signed session cookie), 11.4 (no personal data beyond sub), 1 (no fallback).

const NOW = 1_800_000_000;

describe('signed tokens (session and OAuth state cookies)', () => {
  it('opens a sealed token with the same secret before it expires', async () => {
    const token = await sealToken({ sub: 'sub-1', sid: 'abc', exp: NOW + 60 }, SESSION_SECRET);
    expect(await openToken(token, SESSION_SECRET, NOW)).toEqual({ sub: 'sub-1', sid: 'abc', exp: NOW + 60 });
  });

  it('rejects a payload that was changed after signing', async () => {
    const token = await sealToken({ sub: 'sub-1', sid: 'abc', exp: NOW + 60 }, SESSION_SECRET);
    const [, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'admin', sid: 'abc', exp: NOW + 60 })).toString('base64url');
    expect(await openToken(`${forged}.${signature}`, SESSION_SECRET, NOW)).toBeNull();
  });

  it('rejects a token signed with another secret', async () => {
    const token = await sealToken({ sub: 'sub-1', sid: 'abc', exp: NOW + 60 }, 'another-secret-that-is-long-enough-0123');
    expect(await openToken(token, SESSION_SECRET, NOW)).toBeNull();
  });

  it('rejects an expired token, including one that expires exactly now', async () => {
    const token = await sealToken({ sub: 'sub-1', sid: 'abc', exp: NOW }, SESSION_SECRET);
    expect(await openToken(token, SESSION_SECRET, NOW)).toBeNull();
    expect(await openToken(token, SESSION_SECRET, NOW + 1)).toBeNull();
  });

  it('rejects malformed input without throwing', async () => {
    expect(await openToken('', SESSION_SECRET, NOW)).toBeNull();
    expect(await openToken('not-a-token', SESSION_SECRET, NOW)).toBeNull();
    expect(await openToken('a.b.c', SESSION_SECRET, NOW)).toBeNull();
  });

  it('refuses to seal with an empty secret (explicit error, no fallback)', async () => {
    await expect(sealToken({ sub: 'x', exp: NOW + 1 }, '')).rejects.toThrow('SESSION_SECRET_INVALID');
  });
});

describe('random tokens and hashing', () => {
  it('creates URL-safe random tokens of the configured length without repeats', () => {
    const a = randomToken(32);
    const b = randomToken(32);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('hashes with SHA-256 (hex), so a stored hash never equals the token', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const token = randomToken(32);
    expect(await sha256Hex(token)).not.toContain(token);
  });
});
