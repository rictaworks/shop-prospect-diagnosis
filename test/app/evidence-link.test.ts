import { describe, expect, it } from 'vitest';
import { isHttpUrl } from '../../src/app/views/lead-detail/diagnosis';

// Evidence URLs become links only when they are http(s) (requirements 4.1); everything else is plain text.
describe('isHttpUrl', () => {
  it.each(['http://shop.example.jp/a', 'https://shop.example.jp/a?x=1&y=2'])('accepts %s', (url) => {
    expect(isHttpUrl(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    ' javascript:alert(1)x',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'mailto:a@example.jp',
    '//evil.example/x',
    '/relative/path',
    'ftp://shop.example.jp',
    '',
  ])('rejects %j', (url) => {
    expect(isHttpUrl(url)).toBe(false);
  });
});
