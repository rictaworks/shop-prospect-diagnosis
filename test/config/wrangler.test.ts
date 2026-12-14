import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Requirements 11.1: App Worker + daily Cron + D1 binding in wrangler.toml,
// a separate admin Worker in wrangler.admin.toml, and no Containers/Queues/R2.
// Issue #162: the tracked templates hold no per-operator value (name, database_id, routes, zone_name). Those come from
// the git-ignored operator.json through scripts/operator-config.mjs, which writes the git-ignored wrangler*.deploy.toml.
const ROOT = resolve(__dirname, '../..');
const read = (name: string): string => readFileSync(resolve(ROOT, name), 'utf8');

const D1_NAME = 'shop-prospect-diagnosis';
const D1_BINDING = 'DB';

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

  // W0 (fails today: the template holds the maintainer's database_id)
  it('defines APP_ENV and the D1 binding by name, without a database id', () => {
    expect(toml).toMatch(/\[vars\][\s\S]*APP_ENV\s*=\s*"[a-z]+"/);
    const block = toml.match(/\[\[d1_databases\]\]([\s\S]*?)(?=\n\[|$)/);
    expect(block).not.toBeNull();
    const body = block?.[1] ?? '';
    expect(body).toContain(`binding = "${D1_BINDING}"`);
    expect(body).toContain(`database_name = "${D1_NAME}"`);
    expect(body).not.toMatch(/database_id/);
  });

  it('does not use Containers, Queues or R2', () => {
    expect(toml).not.toMatch(/^\[\[?(containers|queues|r2_buckets)/m);
    expect(toml).not.toMatch(/^\s*(queues|r2_buckets|containers)\s*[.=]/m);
  });
});

describe('wrangler.admin.toml (admin Worker)', () => {
  const toml = read('wrangler.admin.toml');

  // The name is checked against the App Worker name by scripts/operator-config.mjs (O8), not in the templates.
  it('is a separate Worker with its own entry', () => {
    expect(topLevelValue(toml, 'main')).toBe('src/admin/index.ts');
    expect(existsSync(resolve(ROOT, 'src/admin/index.ts'))).toBe(true);
  });

  it('uses the same D1 binding as the App Worker, without a database id', () => {
    const app = read('wrangler.toml').match(/\[\[d1_databases\]\][\s\S]*?(?=\n\[|$)/)?.[0];
    const admin = toml.match(/\[\[d1_databases\]\][\s\S]*?(?=\n\[|$)/)?.[0];
    expect(admin).toBeDefined();
    expect(admin).toBe(app);
    expect(admin).not.toMatch(/database_id/);
  });
});

// W-templates (fails today: the templates hold name, database_id, routes and zone_name)
describe('tracked Wrangler templates hold no operator value (issue #162)', () => {
  it.each(['wrangler.toml', 'wrangler.admin.toml', 'wrangler.site.toml'])(
    '%s has no name, database_id, routes, zone_name or domain',
    (file) => {
      const toml = read(file);
      expect(toml).not.toMatch(/^name\s*=/m);
      expect(toml).not.toMatch(/database_id/);
      expect(toml).not.toMatch(/^routes\s*=/m);
      expect(toml).not.toMatch(/zone_name/);
      expect(toml).not.toContain('rictaworks.jp');
    },
  );
});

describe('wrangler.site.toml (static site Worker)', () => {
  const toml = read('wrangler.site.toml');
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

  // W1 (fails today: there is a route for rictaworks.jp)
  it('is assets only and not on workers.dev; the route comes from operator.json through the generator', () => {
    expect(toml).toMatch(/^workers_dev = false$/m);
    expect(toml).not.toMatch(/^main\s*=/m);
    expect(toml).not.toMatch(/^routes\s*=/m);
    expect(toml).toContain('[assets]');
  });

  // W2 (fails today: the build dry-runs use the tracked names and no --name)
  it('dry-runs the three Workers with a build-only name, so a clean checkout builds without operator.json', () => {
    expect(pkg.scripts.build).toContain('--name build-check-app');
    expect(pkg.scripts.build).toContain('--name build-check-admin');
    expect(pkg.scripts.build).toContain('--name build-check-site');
    expect(pkg.scripts.build).toContain('--config wrangler.site.toml');
    expect(pkg.scripts.build).toContain('--assets .wrangler/site-check');
    expect(pkg.scripts.build).toContain('build-site.mjs --out .wrangler/site-check');
    expect(pkg.scripts.build).not.toContain('--dev');
  });
});

// W3 (fails today: the deploy scripts deploy the tracked templates)
describe('deploy scripts deploy only generated configs (issue #162)', () => {
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const scripts = pkg.scripts;

  it('generates the App and admin configs with one command', () => {
    expect(scripts['deploy:config']).toBe('node scripts/operator-config.mjs app admin');
  });

  it.each([
    ['deploy:app', 'app', 'wrangler.deploy.toml'],
    ['deploy:admin', 'admin', 'wrangler.admin.deploy.toml'],
    ['deploy:site', 'site', 'wrangler.site.deploy.toml'],
  ])('%s runs the generator for %s before wrangler deploy -c %s', (name, target, config) => {
    const command = scripts[name] ?? '';
    expect(command).toContain(`node scripts/operator-config.mjs ${target}`);
    expect(command).toContain(`wrangler deploy -c ${config}`);
    expect(command.indexOf('operator-config.mjs')).toBeLessThan(command.indexOf('wrangler deploy'));
  });

  it('never deploys a tracked template (dry runs excepted)', () => {
    for (const [name, command] of Object.entries(scripts)) {
      for (const deploy of command.matchAll(/wrangler deploy\b([^&|]*)/g)) {
        const args = deploy[1] ?? '';
        if (args.includes('--dry-run')) continue;
        expect(args, `script ${name}`).toMatch(/-c wrangler\.(admin\.|site\.)?deploy\.toml\b/);
      }
    }
  });
});

// W4 (fails today: the operator file and the generated configs are not ignored)
describe('operator values stay out of Git (issue #162)', () => {
  const gitignore = read('.gitignore')
    .split('\n')
    .map((line) => line.trim());

  it('ignores operator.json and the generated deploy configs', () => {
    expect(gitignore).toContain('/operator.json');
    expect(gitignore).toContain('/wrangler*.deploy.toml');
  });
});
