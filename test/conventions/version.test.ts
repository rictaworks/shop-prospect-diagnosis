import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Release audit F-1 (issue #174): every place that holds the version names the same release. docs/RELEASING.md: the
// release number is MM.mm.dd, and package.json keeps the semver form of the same number (01.03.00 -> 1.3.0).
const ROOT = resolve(__dirname, '../..');
const RELEASE = '01.03.00';
const SEMVER = '1.3.0';

const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');

describe('the version is the same in package.json, the lockfile, the API spec and the README (issue #174)', () => {
  it('names the release number in the API spec', () => {
    expect(read('SPEC/api/openapi.yaml').split('\n')).toContain(`  version: "${RELEASE}"`);
  });

  it('names the release number in the README', () => {
    expect(read('README.md')).toContain(`Current version is ${RELEASE}.`);
  });

  it('keeps the semver form in package.json', () => {
    expect(JSON.parse(read('package.json')).version).toBe(SEMVER);
  });

  it('keeps the lockfile on the same version, at the top level and in the root package', () => {
    const lock = JSON.parse(read('package-lock.json'));
    expect(lock.version).toBe(SEMVER);
    expect(lock.packages['']?.version).toBe(SEMVER);
  });
});
