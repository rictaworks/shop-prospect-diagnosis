import { describe, expect, it } from 'vitest';
import siteConfig from '../../config/site.json';
import { read } from './files';

describe('static site Worker configuration', () => {
  const toml = read('wrangler.site.toml');
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

  it('is assets only (no script, no workers.dev address)', () => {
    expect(toml).not.toMatch(/^\s*main\s*=/m);
    expect(toml).toMatch(/^workers_dev = false$/m);
    expect(toml).toMatch(/^name = "shop-prospect-diagnosis-site"$/m);
  });

  it('serves site/ with a 404 page and clean URLs', () => {
    expect(toml).toContain('directory = "./dist/site-public"');
    expect(toml).toContain('not_found_handling = "404-page"');
    expect(toml).toContain('html_handling = "auto-trailing-slash"');
  });

  it('declares no bindings', () => {
    expect(toml).not.toMatch(/\[\[(d1_databases|kv_namespaces|r2_buckets|services)\]\]/);
  });

  it('has a dev script on the port of the default SITE_BASE_URL', () => {
    const port = new URL(siteConfig.devBaseUrl).port;
    expect(pkg.scripts['dev:site']).toContain('-c wrangler.site.toml');
    expect(pkg.scripts['dev:site']).toContain(`--port ${port}`);
    expect(pkg.scripts['dev:site']).toContain('build-site.mjs --dev');
    expect(pkg.scripts['dev:site']).toContain('--assets .wrangler/site-dev');
  });

  it('builds the sign-in link at deploy from the SITE_APP_ORIGIN environment variable read by the script (no shell expansion, no dev origin, no direct wrangler deploy)', () => {
    const deploy = pkg.scripts['deploy:site'] ?? '';
    expect(deploy).toContain('build-site.mjs --out dist/site-public');
    expect(deploy).not.toContain('--app-origin');
    expect(deploy).toContain('wrangler deploy -c wrangler.site.toml');
    expect(deploy).not.toContain('--dev');
    expect(deploy.indexOf('build-site.mjs')).toBeLessThan(deploy.indexOf('wrangler deploy'));
    expect(siteConfig.devAppOrigin).toMatch(/^http:\/\/localhost:\d+$/);
  });

  it('uses no shell variable expansion in any package.json script (cmd.exe, npm default on Windows, does not expand $VAR or %VAR%)', () => {
    for (const [name, command] of Object.entries(pkg.scripts)) {
      expect(command, `script ${name}`).not.toMatch(/\$\{?[A-Za-z_]/);
      expect(command, `script ${name}`).not.toMatch(/%[A-Za-z_]+%/);
    }
  });

  it('is part of the build and has a test script', () => {
    expect(pkg.scripts['build']).toContain('--config wrangler.site.toml');
    expect(pkg.scripts['build']).toContain('build-site.mjs --dev');
    expect(pkg.scripts['build']).toContain('--assets .wrangler/site-check');
    expect(pkg.scripts['test:site']).toBe('vitest run test/site');
  });

  it('is started by the E2E configuration, and the app servers link to it', () => {
    const playwright = read('playwright.config.ts');
    expect(playwright).toContain('wrangler.site.toml');
    expect(playwright).toContain('SITE_BASE_URL:http://localhost:18790');
    expect(playwright).toContain('--app-origin http://localhost:18787');
    expect(playwright).toContain('--assets ${E2E_DIR}/site-public')
    expect(playwright).toContain("const E2E_DIR = '.wrangler/e2e'");
  });
});
