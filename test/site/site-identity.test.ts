import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Issue #192: the operator identity on the public site (contact e-mail, operator name, operator URL and source URL)
// comes from operator.json in production and from config/site-identity.dev.json in development. The site sources hold
// {{TOKEN}} placeholders, and the build replaces them. Each test builds in a temporary project copy, so the
// developer's own operator.json is never read or written.
const ROOT = resolve(__dirname, '../..');
const BASE = 'shop-prospect-diagnosis';
const DEV = JSON.parse(readFileSync(resolve(ROOT, 'config/site-identity.dev.json'), 'utf8')) as Record<string, string>;

const OPERATOR = {
  siteOperatorName: 'Acme Prospecting',
  siteContactEmail: 'help@acme.example.org',
  siteOperatorUrl: 'https://acme.example.org',
  siteSourceUrl: 'https://github.com/acme/shop-prospect',
} as const;

const LITERALS = [
  'info@rictaworks.jp',
  'Ricta Works',
  'https://rictaworks.jp',
  'https://github.com/rictaworks/shop-prospect-diagnosis',
];

/** A project copy with the build script, its helper, the dev identity and the site sources, and optionally operator.json. */
function project(operator: Record<string, string> | 'none' = 'none'): string {
  const dir = mkdtempSync(join(tmpdir(), 'site-identity-'));
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, 'config'));
  cpSync(resolve(ROOT, 'scripts/build-site.mjs'), join(dir, 'scripts/build-site.mjs'));
  cpSync(resolve(ROOT, 'scripts/site-identity.mjs'), join(dir, 'scripts/site-identity.mjs'));
  cpSync(resolve(ROOT, 'config/site-identity.dev.json'), join(dir, 'config/site-identity.dev.json'));
  cpSync(resolve(ROOT, 'config/contact-email.json'), join(dir, 'config/contact-email.json'));
  cpSync(resolve(ROOT, 'site'), join(dir, 'site'), { recursive: true });
  if (operator !== 'none') writeFileSync(join(dir, 'operator.json'), JSON.stringify(operator));
  return dir;
}

function build(dir: string, args: string[]): { status: number | null; stderr: string; out: string } {
  const out = join(dir, 'out');
  const result = spawnSync(process.execPath, [join(dir, 'scripts/build-site.mjs'), '--out', out, ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr, out };
}

function textOf(path: string): string {
  return readFileSync(path, 'utf8');
}

function listFiles(root: string, base: string = root): string[] {
  const found: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) found.push(...listFiles(path, base));
    else found.push(relative(base, path).replace(/\\/g, '/'));
  }
  return found;
}

describe('site operator identity (issue #192)', () => {
  it('the development values come from config/site-identity.dev.json and cover the four identity keys', () => {
    expect(Object.keys(DEV).sort()).toEqual(['contactEmail', 'operatorName', 'operatorUrl', 'sourceUrl']);
  });

  it('a development build uses the development values and leaves no token', () => {
    const dir = project();
    const result = build(dir, ['--identity', 'development']);
    expect(result.status, result.stderr).toBe(0);
    const html = textOf(join(result.out, BASE, 'index.html'));
    expect(html).toContain(`mailto:${DEV.contactEmail}`);
    expect(html).toContain(DEV.operatorName);
    expect(html).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
    for (const literal of LITERALS) expect(html).not.toContain(literal);
  });

  it('a production build fails when operator.json is missing, and writes nothing', () => {
    const dir = project();
    const result = build(dir, []);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_IDENTITY_OPERATOR_MISSING');
    expect(existsSync(result.out)).toBe(false);
  });

  it('a production build names the identity key that has no value', () => {
    const dir = project({ ...OPERATOR, siteContactEmail: '' });
    const result = build(dir, []);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_IDENTITY_VALUE_MISSING');
    expect(result.stderr).toContain('siteContactEmail');
    expect(existsSync(result.out)).toBe(false);
  });

  it('a production build writes the operator values into every page and leaves no token', () => {
    const dir = project(OPERATOR);
    const result = build(dir, []);
    expect(result.status, result.stderr).toBe(0);
    const html = textOf(join(result.out, BASE, 'index.html'));
    expect(html).toContain(`mailto:${OPERATOR.siteContactEmail}`);
    expect(html).toContain(OPERATOR.siteOperatorName);
    expect(html).toContain(OPERATOR.siteOperatorUrl);
    expect(html).toContain(OPERATOR.siteSourceUrl);
    expect(html).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
    for (const page of listFiles(join(result.out, BASE)).filter((name) => name.endsWith('.html'))) {
      const text = textOf(join(result.out, BASE, page));
      expect(text, page).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
      expect(text, page).not.toContain(DEV.contactEmail);
    }
  });

  it('a production build refuses a value with HTML-special characters, and names the key', () => {
    const dir = project({ ...OPERATOR, siteOperatorName: 'Acme & "Partners"' });
    const result = build(dir, []);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_IDENTITY_VALUE_INVALID');
    expect(result.stderr).toContain('siteOperatorName');
  });

  it('a production build refuses a URL that is not https or has a trailing slash', () => {
    const insecure = build(project({ ...OPERATOR, siteOperatorUrl: 'http://acme.example.org' }), []);
    expect(insecure.status).toBe(1);
    expect(insecure.stderr).toContain('siteOperatorUrl');
    const slashed = build(project({ ...OPERATOR, siteSourceUrl: 'https://github.com/acme/shop-prospect/' }), []);
    expect(slashed.status).toBe(1);
    expect(slashed.stderr).toContain('siteSourceUrl');
  });

  it('a build fails on a token that is not a known identity token, in both modes', () => {
    const dir = project(OPERATOR);
    mkdirSync(join(dir, 'site/extra'), { recursive: true });
    writeFileSync(join(dir, 'site/extra/broken.html'), '<p>{{SITE_NOT_A_TOKEN}}</p>');
    const development = build(dir, ['--identity', 'development']);
    expect(development.status).toBe(1);
    expect(development.stderr).toContain('SITE_TOKEN_UNRESOLVED');
    expect(development.stderr).toContain('broken.html');
    const production = build(dir, []);
    expect(production.status).toBe(1);
    expect(production.stderr).toContain('SITE_TOKEN_UNRESOLVED');
  });

  it('binary files are copied unchanged', () => {
    const dir = project(OPERATOR);
    const result = build(dir, []);
    expect(result.status, result.stderr).toBe(0);
    const source = readFileSync(join(dir, 'site/assets/screens/dashboard.png'));
    expect(readFileSync(join(result.out, BASE, 'assets/screens/dashboard.png')).equals(source)).toBe(true);
  });

  it('the site sources hold tokens, not the operator values', () => {
    const files = listFiles(resolve(ROOT, 'site')).filter((name) => name.endsWith('.html'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const text = textOf(resolve(ROOT, 'site', name));
      for (const literal of LITERALS) expect(text, `${name} contains ${literal}`).not.toContain(literal);
    }
  });
});
