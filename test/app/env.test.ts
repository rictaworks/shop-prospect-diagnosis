import { describe, expect, it } from 'vitest';
import { resolveAppEnv, resolveCurrentUser, resolveDevAuthAs } from '../../src/app/env';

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

describe('resolveDevAuthAs', () => {
  it('accepts owner and rep, and defaults to owner when unset or empty', () => {
    expect(resolveDevAuthAs('owner')).toBe('owner');
    expect(resolveDevAuthAs('rep')).toBe('rep');
    expect(resolveDevAuthAs(undefined)).toBe('owner');
    expect(resolveDevAuthAs('')).toBe('owner');
  });

  it('throws on an unknown value instead of falling back', () => {
    expect(() => resolveDevAuthAs('admin')).toThrow(/DEV_AUTH_AS_INVALID/);
    expect(() => resolveDevAuthAs('Rep')).toThrow(/DEV_AUTH_AS_INVALID/);
  });
});

describe('resolveCurrentUser with DEV_AUTH_AS', () => {
  it('maps owner and rep to two distinct fixed development users', () => {
    const owner = resolveCurrentUser('development', 'owner');
    const rep = resolveCurrentUser('development', 'rep');
    expect(owner?.sub).toBe('development-user');
    expect(rep?.sub).toBe('development-rep');
    expect(owner?.isDevelopment).toBe(true);
    expect(rep?.isDevelopment).toBe(true);
    expect(owner?.displayNameKey).not.toBe(rep?.displayNameKey);
  });

  it('defaults to the owner when DEV_AUTH_AS is not set', () => {
    expect(resolveCurrentUser('development', undefined)?.sub).toBe('development-user');
  });

  it('throws on an unknown value in development', () => {
    expect(() => resolveCurrentUser('development', 'root')).toThrow(/DEV_AUTH_AS_INVALID/);
  });

  it('ignores DEV_AUTH_AS entirely in production, even an invalid value', () => {
    expect(resolveCurrentUser('production', 'rep')).toBeNull();
    expect(resolveCurrentUser('production', 'owner')).toBeNull();
    expect(resolveCurrentUser('production', 'root')).toBeNull();
  });
});
