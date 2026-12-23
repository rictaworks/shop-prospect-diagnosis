import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Issue #200: an operator who updates from 01.02.00 must add the operator.json values that 01.03.00 needs before the
// deploy commands. The README says so in a section under this heading.
const README = readFileSync(resolve(__dirname, '../../README.md'), 'utf8');
const HEADING = '### Upgrading from 01.02.00 to 01.03.00';

// The text from the heading to the next heading of level three or higher (or the end of the README).
function upgradeSection(): string {
  const start = README.indexOf(HEADING);
  if (start < 0) return '';
  const next = README.slice(start + HEADING.length).search(/\n#{1,3} /);
  return next < 0 ? README.slice(start) : README.slice(start, start + HEADING.length + next);
}

describe('README: the update from 01.02.00 to 01.03.00 (issue #200)', () => {
  it('has a section under that heading', () => {
    expect(upgradeSection()).not.toBe('');
  });

  it.each([
    'siteContactEmail',
    'siteOperatorName',
    'siteOperatorUrl',
    'siteSourceUrl',
    'CONTACT_EMAIL',
    'npm run deploy:config',
    'npm run deploy:app',
    'npm run deploy:site',
    'CONTACT_EMAIL_MISSING',
  ])('names %s in that section', (text) => {
    expect(upgradeSection()).toContain(text);
  });

  it('says that the update needs no new secret', () => {
    expect(upgradeSection()).toMatch(/no new secret/i);
  });
});
