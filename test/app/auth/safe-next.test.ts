import { describe, expect, it } from 'vitest';
import { safeNext } from '../../../src/app/routes/shared';

describe('safeNext (post-login destination)', () => {
  it('keeps same-site relative paths', () => {
    expect(safeNext('/workspaces')).toBe('/workspaces');
    expect(safeNext('/invite/abc_DEF-123')).toBe('/invite/abc_DEF-123');
    expect(safeNext('/workspaces/1/members?tab=a')).toBe('/workspaces/1/members?tab=a');
  });

  it.each([
    'https://evil.example/x',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    '\t//evil.example',
    '/\\/evil.example',
    'workspaces',
    '',
  ])('refuses %j', (value) => {
    expect(safeNext(value)).toBeUndefined();
  });
});
