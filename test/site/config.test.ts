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
    expect(toml).toContain('directory = "./site"');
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
  });

  it('is part of the build and has a test script', () => {
    expect(pkg.scripts['build']).toContain('--config wrangler.site.toml');
    expect(pkg.scripts['test:site']).toBe('vitest run test/site');
  });

  it('is started by the E2E configuration, and the app servers link to it', () => {
    const playwright = read('playwright.config.ts');
    expect(playwright).toContain('wrangler.site.toml');
    expect(playwright).toContain('SITE_BASE_URL:http://localhost:18790');
  });
});
