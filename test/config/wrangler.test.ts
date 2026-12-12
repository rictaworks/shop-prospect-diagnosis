import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Requirements 11.1: App Worker + daily Cron + D1 binding in wrangler.toml,
// a separate admin Worker in wrangler.admin.toml, and no Containers/Queues/R2.
const ROOT = resolve(__dirname, '../..');
const read = (name: string): string => readFileSync(resolve(ROOT, name), 'utf8');

const D1_NAME = 'shop-prospect-diagnosis';
const D1_BINDING = 'DB';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function topLevelValue(toml: string, key: string): string | undefined {
  const match = toml.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, 'm'));
  return match?.[1];
}

describe('wrangler.toml (App Worker)', () => {
  const toml = read('wrangler.toml');

  it('points at the App Worker entry and has a compatibility date', () => {
    expect(topLevelValue(toml, 'main')).toBe('src/app/index.tsx');
    expect(topLevelValue(toml, 'compatibility_date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(existsSync(resolve(ROOT, 'src/app/index.tsx'))).toBe(true);
  });

  it('is not served on workers.dev (the backend domain stays hidden behind the custom domain)', () => {
    expect(read('wrangler.toml')).toMatch(/^workers_dev\s*=\s*false\s*$/m);
    expect(read('wrangler.admin.toml')).toMatch(/^workers_dev\s*=\s*false\s*$/m);
  });

  it('runs a daily Cron Trigger at JST 00:05 (UTC 15:05)', () => {
    expect(toml).toMatch(/\[triggers\][\s\S]*crons\s*=\s*\[\s*"5 15 \* \* \*"\s*\]/);
  });

  it('defines APP_ENV and the D1 binding with the created database id', () => {
    expect(toml).toMatch(/\[vars\][\s\S]*APP_ENV\s*=\s*"[a-z]+"/);
    const block = toml.match(/\[\[d1_databases\]\]([\s\S]*?)(?=\n\[|$)/);
    expect(block).not.toBeNull();
    const body = block?.[1] ?? '';
    expect(body).toContain(`binding = "${D1_BINDING}"`);
    expect(body).toContain(`database_name = "${D1_NAME}"`);
    const id = body.match(/database_id\s*=\s*"([^"]+)"/)?.[1] ?? '';
    expect(id).toMatch(UUID);
  });

  it('does not use Containers, Queues or R2', () => {
    expect(toml).not.toMatch(/^\[\[?(containers|queues|r2_buckets)/m);
    expect(toml).not.toMatch(/^\s*(queues|r2_buckets|containers)\s*[.=]/m);
  });
});

describe('wrangler.admin.toml (admin Worker)', () => {
  const toml = read('wrangler.admin.toml');

  it('is a separate Worker with its own entry', () => {
    expect(topLevelValue(toml, 'main')).toBe('src/admin/index.ts');
    expect(topLevelValue(toml, 'name')).not.toBe(topLevelValue(read('wrangler.toml'), 'name'));
    expect(existsSync(resolve(ROOT, 'src/admin/index.ts'))).toBe(true);
  });

  it('uses the same D1 database and binding as the App Worker', () => {
    const app = read('wrangler.toml').match(/\[\[d1_databases\]\][\s\S]*?(?=\n\[|$)/)?.[0];
    const admin = toml.match(/\[\[d1_databases\]\][\s\S]*?(?=\n\[|$)/)?.[0];
    expect(admin).toBeDefined();
    expect(admin).toBe(app);
  });
});

describe('wrangler.site.toml (static site Worker)', () => {
  const toml = read('wrangler.site.toml');
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

  // W1 (fails today: there is no route)
  it('is assets only, not on workers.dev, and routed at the product page base', () => {
    expect(toml).toMatch(/^workers_dev = false$/m);
    expect(toml).not.toMatch(/^main\s*=/m);
    // The zone is the deployer's own; test/site/config.test.ts checks zone_name against the route host.
    expect(toml).toMatch(/^\s*\{ pattern = "[^"/]+\/shop-prospect-diagnosis\/\*"/m);
  });

  // W2 (fails today: the build script still passes --dev and the flat output)
  it('dry-runs the site Worker with the route in npm run build', () => {
    expect(pkg.scripts['build']).toContain('--config wrangler.site.toml');
    expect(pkg.scripts['build']).toContain('--assets .wrangler/site-check');
    expect(pkg.scripts['build']).toContain('build-site.mjs --out .wrangler/site-check');
    expect(pkg.scripts['build']).not.toContain('--dev');
  });
});
