import { describe, expect, it } from 'vitest';
import { createLogger, formatJst, redactFields, redactPath } from '../../src/app/logger';

const FIXED = new Date('2026-12-10T05:08:09.123Z'); // 14:08:09.123 JST

describe('formatJst', () => {
  it('formats a Date as an ISO-8601 timestamp with the +09:00 offset', () => {
    expect(formatJst(FIXED)).toBe('2026-12-10T14:08:09.123+09:00');
  });
});

describe('redactFields', () => {
  it('drops values under keys that may hold secrets, reply text or personal data', () => {
    const out = redactFields({
      apiKey: 'AIza-secret',
      geminiKey: 'x',
      jevToken: 'y',
      authorization: 'Bearer z',
      password: 'p',
      replyBody: 'Thanks, please stop',
      text: 'hello',
      email: 'owner@example.com',
      phone: '03-1234-5678',
      ownerName: 'Taro',
      storeUrl: 'https://example.com',
    });
    expect(out).toEqual({ storeUrl: 'https://example.com' });
  });

  it('masks email addresses and phone numbers that appear inside allowed values', () => {
    const out = redactFields({ detail: 'contact owner@example.com or 03-1234-5678' });
    expect(JSON.stringify(out)).not.toContain('owner@example.com');
    expect(JSON.stringify(out)).not.toContain('03-1234-5678');
  });
});

describe('createLogger', () => {
  it('writes one JSON line with level, JST time, request id and event', () => {
    const lines: string[] = [];
    const log = createLogger({ requestId: 'req-1', now: () => FIXED, sink: (l) => lines.push(l) });
    log.info('request.completed', { status: 200, durationMs: 3 });
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '{}');
    expect(entry).toEqual({
      level: 'info',
      ts: '2026-12-10T14:08:09.123+09:00',
      requestId: 'req-1',
      event: 'request.completed',
      status: 200,
      durationMs: 3,
    });
  });

  it('never writes secret-like fields even when a caller passes them', () => {
    const lines: string[] = [];
    const log = createLogger({ requestId: 'req-2', now: () => FIXED, sink: (l) => lines.push(l) });
    log.error('provider.failed', { apiKey: 'AIza-secret', reply: 'private reply' });
    expect(lines[0]).not.toContain('AIza-secret');
    expect(lines[0]).not.toContain('private reply');
  });

  it('keeps separate state per instance (no module-level mutable state)', () => {
    const a: string[] = [];
    const b: string[] = [];
    createLogger({ requestId: 'a', now: () => FIXED, sink: (l) => a.push(l) }).info('x');
    createLogger({ requestId: 'b', now: () => FIXED, sink: (l) => b.push(l) }).info('y');
    expect(JSON.parse(a[0] ?? '{}').requestId).toBe('a');
    expect(JSON.parse(b[0] ?? '{}').requestId).toBe('b');
  });
});

describe('redactPath', () => {
  it('redacts the token segment of an invitation path', () => {
    expect(redactPath('/invite/abc123SECRET')).toBe('/invite/[redacted]');
    expect(redactPath('/invite/abc123SECRET/accept')).toBe('/invite/[redacted]/accept');
  });

  it('drops the whole query string so next, code and state never reach the logs', () => {
    expect(redactPath('/login?next=%2Finvite%2Fabc123SECRET')).toBe('/login');
    expect(redactPath('/auth/google/callback?code=C0DE&state=ST8')).toBe('/auth/google/callback');
    expect(redactPath('/optout?a=1&token=abc123SECRET')).toBe('/optout');
  });

  it('leaves other paths unchanged', () => {
    expect(redactPath('/workspaces/w1/members')).toBe('/workspaces/w1/members');
  });
});
