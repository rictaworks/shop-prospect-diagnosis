import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import siteConfig from '../../config/site.json';
import { ROOT, SITE_DIR } from './files';

const SCRIPT = resolve(ROOT, 'scripts/build-site.mjs');

function listAll(root: string, base: string = root): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, name.name);
    if (name.isDirectory()) out.push(...listAll(path, base));
    else out.push(relative(base, path));
  }
  return out.sort();
}

function freshOut(): string {
  return join(mkdtempSync(join(tmpdir(), 'site-build-')), 'out');
}

// The child env is built explicitly: SITE_APP_ORIGIN is removed from the inherited environment so that
// a developer or CI machine with it exported cannot change what these tests observe.
function run(args: string[], env: Record<string, string> = {}): { status: number | null; stderr: string; stdout: string } {
  const { SITE_APP_ORIGIN: _ignored, ...inherited } = process.env;
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...inherited, ...env },
  });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

describe('scripts/build-site.mjs', () => {
  it('builds with an https app origin: sign-in link replaced, every file copied', () => {
    const out = freshOut();
    const result = run(['--out', out, '--app-origin', 'https://app.example.test']);
    expect(result.status).toBe(0);
    expect(listAll(out)).toEqual(listAll(SITE_DIR));
    const index = readFileSync(join(out, 'index.html'), 'utf8');
    expect(index).toContain('href="https://app.example.test/login"');
    expect(index).not.toContain('/app-sign-in');
    for (const name of listAll(SITE_DIR).filter((n) => n !== 'index.html')) {
      expect(readFileSync(join(out, name)).equals(readFileSync(join(SITE_DIR, name)))).toBe(true);
    }
    expect(existsSync(join(out, '_headers'))).toBe(true);
  });

  it.each([[[]], [['--app-origin', '']]])('stops with SITE_APP_ORIGIN_MISSING for %j and writes nothing', (extra) => {
    const out = freshOut();
    const result = run(['--out', out, ...(extra as string[])]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_APP_ORIGIN_MISSING');
    expect(existsSync(out)).toBe(false);
  });

  it.each(['http://app.example.test', 'https://app.example.test/path', 'https://u:p@app.example.test', 'not a url'])(
    'stops with SITE_APP_ORIGIN_INVALID for %j',
    (origin) => {
      const out = freshOut();
      const result = run(['--out', out, '--app-origin', origin]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('SITE_APP_ORIGIN_INVALID');
      expect(existsSync(out)).toBe(false);
    },
  );

  it('accepts a trailing slash', () => {
    const out = freshOut();
    expect(run(['--out', out, '--app-origin', 'https://app.example.test/']).status).toBe(0);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('href="https://app.example.test/login"');
  });

  it('--dev uses the configured local app origin, and accepts an http override', () => {
    const out = freshOut();
    expect(run(['--dev', '--out', out]).status).toBe(0);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(`href="${siteConfig.devAppOrigin}/login"`);
    const other = freshOut();
    expect(run(['--dev', '--out', other, '--app-origin', 'http://localhost:18787']).status).toBe(0);
    expect(readFileSync(join(other, 'index.html'), 'utf8')).toContain('href="http://localhost:18787/login"');
  });

  it('stops with SITE_OUT_MISSING without --out', () => {
    const result = run(['--dev']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_OUT_MISSING');
  });

  it('stops with SITE_OUT_STALE and keeps the stale file', () => {
    const out = freshOut();
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'old.html'), 'old');
    const result = run(['--dev', '--out', out]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SITE_OUT_STALE');
    expect(result.stderr).toContain('old.html');
    expect(existsSync(join(out, 'old.html'))).toBe(true);
  });

  it('is idempotent into the same output directory', () => {
    const out = freshOut();
    expect(run(['--dev', '--out', out]).status).toBe(0);
    expect(run(['--dev', '--out', out]).status).toBe(0);
  });

  describe('SITE_APP_ORIGIN environment variable (used when --app-origin is not given)', () => {
    it('reads SITE_APP_ORIGIN when --app-origin is not passed', () => {
      const out = freshOut();
      const result = run(['--out', out], { SITE_APP_ORIGIN: 'https://app.example.test' });
      expect(result.status).toBe(0);
      const index = readFileSync(join(out, 'index.html'), 'utf8');
      expect(index).toContain('href="https://app.example.test/login"');
      expect(index).not.toContain('/app-sign-in');
    });

    it.each(['http://app.example.test', 'https://app.example.test/path', 'https://u:p@app.example.test', '$SITE_APP_ORIGIN'])(
      'validates the SITE_APP_ORIGIN value %j like --app-origin and writes nothing',
      (origin) => {
        const out = freshOut();
        const result = run(['--out', out], { SITE_APP_ORIGIN: origin });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('SITE_APP_ORIGIN_INVALID');
        expect(existsSync(out)).toBe(false);
      },
    );

    it.each([{}, { SITE_APP_ORIGIN: '' }])(
      'stops with SITE_APP_ORIGIN_MISSING when the variable is unset or empty (%j) and writes nothing',
      (env) => {
        const out = freshOut();
        const result = run(['--out', out], env);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('SITE_APP_ORIGIN_MISSING');
        expect(existsSync(out)).toBe(false);
      },
    );

    it('gives --app-origin precedence over SITE_APP_ORIGIN', () => {
      const out = freshOut();
      const result = run(['--out', out, '--app-origin', 'https://arg.example.test'], {
        SITE_APP_ORIGIN: 'https://env.example.test',
      });
      expect(result.status).toBe(0);
      const index = readFileSync(join(out, 'index.html'), 'utf8');
      expect(index).toContain('href="https://arg.example.test/login"');
      expect(index).not.toContain('env.example.test');
    });

    it('ignores SITE_APP_ORIGIN under --dev and uses the configured dev origin', () => {
      const out = freshOut();
      const result = run(['--dev', '--out', out], { SITE_APP_ORIGIN: 'https://env.example.test' });
      expect(result.status).toBe(0);
      const index = readFileSync(join(out, 'index.html'), 'utf8');
      expect(index).toContain(`href="${siteConfig.devAppOrigin}/login"`);
      expect(index).not.toContain('env.example.test');
    });
  });

  it('prints one summary line', () => {
    const out = freshOut();
    const stdout = execFileSync(process.execPath, [SCRIPT, '--dev', '--out', out], { encoding: 'utf8' });
    expect(stdout.trim().split('\n')).toHaveLength(1);
    expect(stdout).toContain('site built:');
  });
});
