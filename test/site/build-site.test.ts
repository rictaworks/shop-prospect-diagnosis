import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, SITE_DIR, readSite } from './files';

const SCRIPT = resolve(ROOT, 'scripts/build-site.mjs');
const BASE_DIR = 'shop-prospect-diagnosis';

function listAll(root: string, base: string = root): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, name.name);
    if (name.isDirectory()) out.push(...listAll(path, base));
    else out.push(relative(base, path).replace(/\\/g, '/'));
  }
  return out.sort();
}

function freshOut(): string {
  return join(mkdtempSync(join(tmpdir(), 'site-build-')), 'out');
}

// The child env is the inherited one plus the explicit overrides of each test.
function run(
  args: string[],
  env: Record<string, string> = {},
): { status: number | null; stderr: string; stdout: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

describe('scripts/build-site.mjs', () => {
  // B1 (fails today: the output is flat and the script requires an app origin). Issue #192: text files get the
  // development identity in place of their placeholders; binary files are copied byte for byte.
  it('writes every site file under <out>/shop-prospect-diagnosis/ and _headers at the root, with the identity placeholders replaced', () => {
    const out = freshOut();
    const result = run(['--identity', 'development', '--out', out]);
    expect(result.status).toBe(0);
    const expected = listAll(SITE_DIR).map((name) => (name === '_headers' ? name : `${BASE_DIR}/${name}`));
    expect(listAll(out)).toEqual(expected.sort());
    for (const name of listAll(SITE_DIR)) {
      const target = name === '_headers' ? join(out, name) : join(out, BASE_DIR, name);
      const source = readFileSync(join(SITE_DIR, name));
      if (/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|eot|pdf)$/i.test(name)) {
        expect(readFileSync(target).equals(source)).toBe(true);
      } else {
        expect(readFileSync(target, 'utf8')).toBe(readSite(`site/${name}`));
      }
    }
  });

  // B2 (fails today: the root holds index.html, assets/ and the other pages)
  it('writes nothing at the output root except _headers and the base directory', () => {
    const out = freshOut();
    expect(run(['--identity', 'development', '--out', out]).status).toBe(0);
    expect(readdirSync(out).sort()).toEqual(['_headers', BASE_DIR]);
  });

  // B3 (fails today: the links are root-relative and the build needs an origin)
  it('the built HTML and CSS reference nothing outside the base, and every base link resolves to a file', () => {
    const out = freshOut();
    expect(run(['--identity', 'development', '--out', out]).status).toBe(0);
    const outsideBase = /(?:href|src)="\/(?!shop-prospect-diagnosis\/)/;
    const cssUrlRoot = /url\(\s*['"]?\//;
    const built = listAll(join(out, BASE_DIR)).filter((name) => /\.(html|css)$/.test(name));
    expect(built.length).toBeGreaterThan(0);
    for (const name of built) {
      const text = readFileSync(join(out, BASE_DIR, name), 'utf8');
      expect(text, name).not.toMatch(outsideBase);
      expect(text, name).not.toMatch(cssUrlRoot);
      for (const match of text.matchAll(/(?:href|src)="(\/shop-prospect-diagnosis\/[^"#?]*)"/g)) {
        const path = match[1] as string;
        const target = path.endsWith('/') ? join(out, path, 'index.html') : join(out, path);
        expect(existsSync(target), `${name} links ${path}`).toBe(true);
      }
    }
  });

  // B4 (fails today: the header block is /*)
  it('the built _headers applies to the base path', () => {
    const out = freshOut();
    expect(run(['--identity', 'development', '--out', out]).status).toBe(0);
    const first = readFileSync(join(out, '_headers'), 'utf8')
      .split('\n')
      .find((line) => line.length > 0 && !/^\s/.test(line));
    expect(first).toBe(`/${BASE_DIR}/*`);
  });

  // B5 (fails today: 404.html is written at the output root)
  it('404.html is under the base, not at the output root', () => {
    const out = freshOut();
    expect(run(['--identity', 'development', '--out', out]).status).toBe(0);
    expect(existsSync(join(out, BASE_DIR, '404.html'))).toBe(true);
    expect(existsSync(join(out, '404.html'))).toBe(false);
  });

  // B6 (fails today: the flags are still accepted)
  it.each(['--dev', '--app-origin'])(
    'rejects the removed flag %s with SITE_ARGUMENT_UNKNOWN and writes nothing',
    (flag) => {
      const out = freshOut();
      const result = run(['--identity', 'development', '--out', out, flag, 'https://app.example.test']);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('SITE_ARGUMENT_UNKNOWN');
      expect(existsSync(out)).toBe(false);
    },
  );

  // B7 (fails today: the sign-in origin from the environment is written into index.html)
  it('reads no SITE_APP_ORIGIN and writes no app origin into any file', () => {
    const out = freshOut();
    const result = run(['--identity', 'development', '--out', out], { SITE_APP_ORIGIN: 'https://x.example.test' });
    expect(result.status).toBe(0);
    for (const name of listAll(out)) {
      expect(readFileSync(join(out, name), 'utf8'), name).not.toContain('x.example.test');
    }
  });

  it('stops with SITE_OUT_MISSING without --out', () => {
    const result = run([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_OUT_MISSING');
  });

  it('stops with SITE_OUT_STALE and keeps the stale file', () => {
    const out = freshOut();
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'old.html'), 'old');
    const result = run(['--identity', 'development', '--out', out]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_OUT_STALE');
    expect(result.stderr).toContain('old.html');
    expect(existsSync(join(out, 'old.html'))).toBe(true);
  });

  it('stops with SITE_OUT_STALE for a flat build of the previous layout and keeps its files', () => {
    const out = freshOut();
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'index.html'), 'flat');
    const result = run(['--identity', 'development', '--out', out]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_OUT_STALE');
    expect(result.stderr).toContain('index.html');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toBe('flat');
    expect(existsSync(join(out, BASE_DIR))).toBe(false);
  });

  it('is idempotent into the same output directory', () => {
    const out = freshOut();
    expect(run(['--identity', 'development', '--out', out]).status).toBe(0);
    expect(run(['--identity', 'development', '--out', out]).status).toBe(0);
  });

  it('prints one summary line that names the base path', () => {
    const out = freshOut();
    const stdout = execFileSync(process.execPath, [SCRIPT, '--identity', 'development', '--out', out], {
      encoding: 'utf8',
    });
    expect(stdout.trim().split('\n')).toHaveLength(1);
    expect(stdout).toContain('site built');
    expect(stdout).toContain('/shop-prospect-diagnosis/');
  });
});
