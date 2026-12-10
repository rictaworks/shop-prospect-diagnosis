import { describe, expect, it } from 'vitest';
import { resolveAppEnv, resolveCurrentUser } from '../../src/app/env';

describe('resolveAppEnv', () => {
  it('accepts development and production', () => {
    expect(resolveAppEnv('development')).toBe('development');
    expect(resolveAppEnv('production')).toBe('production');
  });

  it('throws on a missing or unknown value instead of falling back', () => {
    expect(() => resolveAppEnv(undefined)).toThrow(/APP_ENV_INVALID/);
    expect(() => resolveAppEnv('')).toThrow(/APP_ENV_INVALID/);
    expect(() => resolveAppEnv('staging')).toThrow(/APP_ENV_INVALID/);
  });
});

describe('resolveCurrentUser', () => {
  it('is authenticated as a development user only when APP_ENV is development', () => {
    const user = resolveCurrentUser('development');
    expect(user).not.toBeNull();
    expect(user?.sub).toBe('development-user');
  });

  it('has no user in production, so no developer shortcut exists there', () => {
    expect(resolveCurrentUser('production')).toBeNull();
  });
});
