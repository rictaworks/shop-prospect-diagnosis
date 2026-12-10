import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateInvitation, formatJstSeconds, invitationExpiry } from '../../../src/app/auth/invitations';
import { isSameOriginRequest } from '../../../src/app/auth/csrf';

// Requirements 2 (invitations), 11.4 (token stored as hash only), 11.1 (CSRF on state-changing requests).

const ROOT = resolve(__dirname, '../../..');

describe('invitation rules', () => {
  const inv = { expiresAt: '2026-12-17T09:00:00+09:00', usedAt: null as string | null };

  it('is valid before expiry and unused', () => {
    expect(evaluateInvitation(inv, '2026-12-16T09:00:00+09:00')).toBe('valid');
  });

  it('is expired at and after its expiry instant', () => {
    expect(evaluateInvitation(inv, '2026-12-17T09:00:00+09:00')).toBe('expired');
    expect(evaluateInvitation(inv, '2026-12-20T00:00:00+09:00')).toBe('expired');
  });

  it('is used once usedAt is set, even if not yet expired', () => {
    expect(evaluateInvitation({ ...inv, usedAt: '2026-12-11T10:00:00+09:00' }, '2026-12-12T09:00:00+09:00')).toBe('used');
  });

  it('expires 7 days after creation by default (config/auth.json)', () => {
    const created = new Date('2026-12-10T09:00:00+09:00');
    expect(invitationExpiry(created)).toBe('2026-12-17T09:00:00+09:00');
  });

  it('formats instants as JST with an explicit offset and no fraction seconds', () => {
    expect(formatJstSeconds(new Date('2026-12-10T00:00:00.456Z'))).toBe('2026-12-10T09:00:00+09:00');
  });
});

describe('same-origin check for state-changing requests', () => {
  const request = (origin: string | null) =>
    new Request('http://localhost/logout', {
      method: 'POST',
      headers: origin === null ? {} : { origin },
    });

  it('accepts an Origin equal to the request origin', () => {
    expect(isSameOriginRequest(request('http://localhost'))).toBe(true);
  });

  it('rejects another origin, a different scheme, or a missing Origin', () => {
    expect(isSameOriginRequest(request('https://evil.example'))).toBe(false);
    expect(isSameOriginRequest(request('https://localhost'))).toBe(false);
    expect(isSameOriginRequest(request('null'))).toBe(false);
    expect(isSameOriginRequest(request(null))).toBe(false);
  });
});

describe('configuration', () => {
  it('keeps thresholds in config/auth.json, not in code', () => {
    const config = JSON.parse(readFileSync(resolve(ROOT, 'config/auth.json'), 'utf8')) as {
      session: { maxAgeSeconds: number; secretMinLength: number };
      oauth: { stateMaxAgeSeconds: number };
      invitation: { ttlHours: number; tokenBytes: number };
    };
    expect(config.session.maxAgeSeconds).toBe(604800);
    expect(config.session.secretMinLength).toBe(32);
    expect(config.oauth.stateMaxAgeSeconds).toBe(600);
    expect(config.invitation.ttlHours).toBe(168);
    expect(config.invitation.tokenBytes).toBe(32);
  });
});
