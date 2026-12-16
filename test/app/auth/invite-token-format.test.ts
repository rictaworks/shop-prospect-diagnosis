import { describe, expect, it } from 'vitest';
import { isWellFormedToken } from '../../../src/app/routes/invite';

// Invitation tokens are base64url text of tokenBytes random bytes (32 bytes gives 43 characters). The check is a length
// comparison plus a fixed character class. A route test cannot tell this check apart from a database miss (both give
// 404), so the accepted set is pinned here directly.
describe('invitation token format (isWellFormedToken)', () => {
  it('accepts a 43-character token from the base64url alphabet', () => {
    expect(isWellFormedToken('A'.repeat(43))).toBe(true);
    expect(isWellFormedToken(`${'a'.repeat(20)}-_${'0'.repeat(21)}`)).toBe(true);
  });

  it.each([
    ['too short', 'A'.repeat(42)],
    ['too long', 'A'.repeat(44)],
    ['empty', ''],
    ['standard base64 "+"', `${'A'.repeat(42)}+`],
    ['standard base64 "/"', `${'A'.repeat(42)}/`],
    ['padding "="', `${'A'.repeat(42)}=`],
    ['trailing newline', `${'A'.repeat(43)}\n`],
    ['space', `${'A'.repeat(42)} `],
    ['non-ASCII', `${'A'.repeat(42)}é`],
  ])('rejects a %s', (_label, token) => {
    expect(isWellFormedToken(token)).toBe(false);
  });
});
