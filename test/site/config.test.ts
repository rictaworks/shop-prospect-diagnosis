import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import siteConfig from '../../config/site.json';
import { ROOT, read, siteHtmlFiles } from './files';

const SKIPPED_DIRS = new Set(['node_modules', '.git', '.wrangler', 'dist', 'DELETE', 'test', 'test-results', 'playwright-report']);
const SCANNED_EXTENSIONS = /\.(ts|tsx|mjs|js|json|toml|md|html|css|txt)$|(^|\/)_headers$/;

/** Every text file of the repository outside the skipped directories, relative to the root. */
function repoTextFiles(dir: string = ROOT): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) out.push(...repoTextFiles(join(dir, entry.name)));
      continue;
    }
    const path = join(dir, entry.name);
    const name = relative(ROOT, path).split(sep).join('/');
    if (SCANNED_EXTENSIONS.test(name) && statSync(path).isFile()) out.push(name);
  }
  return out;
}

/** The entries of `routes` in a wrangler config (commented lines ignored), each pattern split into host and path. */
function routesOf(toml: string): { host: string; path: string; zone: string }[] {
  const block = (toml.match(/^routes = \[([\s\S]*?)^\]/m)?.[1] ?? '').replace(/^\s*#.*$/gm, '');
  return (block.match(/\{[^}]*\}/g) ?? []).map((entry) => {
    const [, host = '', path = ''] = entry.match(/\bpattern = "([^"/]*)([^"]*)"/) ?? [];
    return { host, path, zone: entry.match(/\bzone_name = "([^"]*)"/)?.[1] ?? '' };
  });
}

describe('static site Worker configuration', () => {
  const toml = read('wrangler.site.toml');
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

  it('is assets only (no script, no workers.dev address)', () => {
    expect(toml).not.toMatch(/^\s*main\s*=/m);
    expect(toml).toMatch(/^workers_dev = false$/m);
    expect(toml).toMatch(/^name = "shop-prospect-diagnosis-site"$/m);
  });

  // C1: self-hosters put their own zone here (README), so the shape of the routes is fixed and the zone is not.
  it('routes the Worker only at /shop-prospect-diagnosis and below on one zone and keeps workers_dev = false', () => {
    const routes = routesOf(toml);
    expect(routes.map((route) => route.path).sort()).toEqual([
      '/shop-prospect-diagnosis',
      '/shop-prospect-diagnosis/*',
    ]);
    for (const { host, zone } of routes) {
      expect(host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      expect(zone).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      // The host is the zone or a subdomain of it; the leading dot keeps badexample.com out of example.com.
      expect(host === zone || host.endsWith(`.${zone}`), `host ${host} is outside zone ${zone}`).toBe(true);
    }
    expect(new Set(routes.map((route) => route.host)).size).toBe(1);
    expect(new Set(routes.map((route) => route.zone)).size).toBe(1);
    expect(toml).not.toContain('custom_domain');
    expect(toml).toMatch(/^workers_dev = false$/m);
    expect(toml.indexOf('routes = [')).toBeLessThan(toml.indexOf('[assets]'));
  });

  it('serves the built directory with a 404 page and clean URLs', () => {
    expect(toml).toContain('directory = "./dist/site-public"');
    expect(toml).toContain('not_found_handling = "404-page"');
    expect(toml).toContain('html_handling = "auto-trailing-slash"');
  });

  it('declares no bindings', () => {
    expect(toml).not.toMatch(/\[\[(d1_databases|kv_namespaces|r2_buckets|services)\]\]/);
  });

  // C2 (fails today: the dev script passes --dev and the flat output)
  it('has a dev script on the port of the local base URL, building into the base layout without --dev', () => {
    const port = new URL(siteConfig.devBaseUrl).port;
    expect(pkg.scripts['dev:site']).toContain('-c wrangler.site.toml');
    expect(pkg.scripts['dev:site']).toContain(`--port ${port}`);
    expect(pkg.scripts['dev:site']).toContain('build-site.mjs --out .wrangler/site-dev');
    expect(pkg.scripts['dev:site']).not.toContain('--dev');
    expect(pkg.scripts['dev:site']).toContain('--assets .wrangler/site-dev');
  });

  // C3 (fails today: the deploy script passes --app-origin and config has devAppOrigin)
  it('deploys the build without an origin option, the build before wrangler deploy, and no dev origin in config', () => {
    const deploy = pkg.scripts['deploy:site'] ?? '';
    expect(deploy).toContain('build-site.mjs --out dist/site-public');
    expect(deploy).not.toContain('--app-origin');
    expect(deploy).not.toContain('--dev');
    expect(deploy).toContain('wrangler deploy -c wrangler.site.toml');
    expect(deploy.indexOf('build-site.mjs')).toBeLessThan(deploy.indexOf('wrangler deploy'));
    expect(Object.keys(siteConfig)).toEqual(['devBaseUrl']);
  });

  it('uses no shell variable expansion in any package.json script (cmd.exe, npm default on Windows, does not expand $VAR or %VAR%)', () => {
    for (const [name, command] of Object.entries(pkg.scripts)) {
      expect(command, `script ${name}`).not.toMatch(/\$\{?[A-Za-z_]/);
      expect(command, `script ${name}`).not.toMatch(/%[A-Za-z_]+%/);
    }
  });

  // C4 (fails today: the build script passes --dev)
  it('is part of the build: the build check output goes to the base layout and is dry-run as the site Worker', () => {
    expect(pkg.scripts['build']).toContain('--config wrangler.site.toml');
    expect(pkg.scripts['build']).toContain('build-site.mjs --out .wrangler/site-check');
    expect(pkg.scripts['build']).toContain('--assets .wrangler/site-check');
    expect(pkg.scripts['build']).not.toContain('--dev');
    expect(pkg.scripts['test:site']).toBe('vitest run test/site');
  });

  // C5 (fails today: the E2E server passes --app-origin and the base URL has no path)
  it('is started by the E2E configuration on the base path, and the app servers still link to it', () => {
    const playwright = read('playwright.config.ts');
    expect(playwright).toContain('wrangler.site.toml');
    expect(playwright).toContain('build-site.mjs --out ${E2E_DIR}/site-public');
    expect(playwright).toContain("'http://localhost:18790/shop-prospect-diagnosis/'");
    expect(playwright.split("'http://localhost:18790/shop-prospect-diagnosis/'").length - 1).toBeGreaterThanOrEqual(2);
    expect(playwright).not.toContain('--app-origin');
    expect(playwright).toContain('SITE_BASE_URL:http://localhost:18790');
    expect(playwright).toContain('--assets ${E2E_DIR}/site-public');
    expect(playwright).toContain("const E2E_DIR = '.wrangler/e2e'");
  });

  // C6 (fails today: the removed sign-in needles occur in README.md, scripts/build-site.mjs, wrangler.site.toml and site/index.html)
  it('leaves no SITE_APP_ORIGIN, /app-sign-in or site link to /login outside DELETE/ and test/', () => {
    const offenders: string[] = [];
    for (const file of repoTextFiles().filter((name) => !name.startsWith('docs/releases/'))) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      if (text.includes('SITE_APP_ORIGIN') || text.includes('/app-sign-in')) offenders.push(file);
    }
    for (const file of siteHtmlFiles()) {
      if (/href="[^"]*\/login"/.test(readFileSync(file, 'utf8'))) offenders.push(relative(ROOT, file));
    }
    expect(offenders).toEqual([]);
  });

  it('is present in the scanned tree', () => {
    expect(existsSync(join(ROOT, 'wrangler.site.toml'))).toBe(true);
    expect(repoTextFiles()).toContain('wrangler.site.toml');
  });
});
