import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Guard for release gate finding D-2, extended to the development scripts (PC security gate on main 43f4070, issue
// #172): no RegExp is built at run time in scripts/. Regular expression literals such as /[a-z]/ are not affected.
const SCRIPTS = resolve(__dirname, '../../scripts');

const scriptNames = readdirSync(SCRIPTS)
  .filter((name) => /\.(mjs|js|ts)$/.test(name))
  .sort();

describe('no run-time RegExp in scripts/ (release gate D-2)', () => {
  it('scans the development scripts', () => {
    expect(scriptNames).toContain('i18n-factcheck.mjs');
    expect(scriptNames).toContain('i18n-factcheck-fix.mjs');
  });

  it('builds no RegExp in any script', () => {
    const offenders = scriptNames.filter((name) => /\bRegExp\s*\(/.test(readFileSync(resolve(SCRIPTS, name), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
