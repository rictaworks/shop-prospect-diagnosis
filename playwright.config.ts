import { defineConfig } from '@playwright/test';

// E2E (issue #24): `npx playwright test test/e2e --trace off`
// Four local Workers are started by `webServer` (sharing one local D1 under .wrangler/e2e/state, migrated and
// seeded on start). Output of each server is tee'd to .wrangler/e2e/<name>.log so the specs can scan the server
// log for key values and reply text.
//   owner  http://localhost:18787  APP_ENV=development, DEV_AUTH_AS=owner
//   rep    http://localhost:18789  APP_ENV=development, DEV_AUTH_AS=rep
//   admin  http://localhost:18788  admin Worker, APP_ENV=development
//   site   http://localhost:18790/shop-prospect-diagnosis/  static site Worker (wrangler.site.toml); the app servers
//          link to it through SITE_BASE_URL
// The per-PR user-test specs (test/pr-issue-*) use the same ports: run them with `--project=pr` (they expect
// the owner server on 18787; set E2E_PR_BASE_URL=http://localhost:18789 for specs that need the Rep, and
// ADMIN_BASE_URL=http://localhost:18788 for the admin spec).
const E2E_DIR = '.wrangler/e2e';
const D1_NAME = 'shop-prospect-diagnosis';

// All three Workers share one local D1 (so the Owner sees what the Rep created). Playwright starts the
// servers one after another, so the first one (owner) migrates and seeds before the others open the database.
const PERSIST = `${E2E_DIR}/state`;

// CI (issue #108): GitHub Actions sets CI=true. There the run also writes an HTML report (uploaded as an artifact
// on failure) and rejects a committed test.only. Local runs keep the list reporter only.
const ON_CI = Boolean(process.env['CI']);

function serverCommand(name: string, config: string, port: number, inspector: number, extraVars: string, setup: boolean): string {
  const migrate = `npx wrangler d1 migrations apply ${D1_NAME} --local --persist-to ${PERSIST} -c ${config}`;
  const seed = `npx wrangler d1 execute ${D1_NAME} --local --persist-to ${PERSIST} -c ${config} --file scripts/dev-seed.sql`;
  const dev = `npx wrangler dev -c ${config} --port ${port} --inspector-port ${inspector} --persist-to ${PERSIST} --var APP_ENV:development ${extraVars}`;
  const prepare = setup ? `${migrate} > ${E2E_DIR}/${name}.setup.log 2>&1 && ${seed} >> ${E2E_DIR}/${name}.setup.log 2>&1 && ` : '';
  return `mkdir -p ${E2E_DIR} && ${prepare}${dev} 2>&1 | tee ${E2E_DIR}/${name}.log`;
}

export default defineConfig({
  testDir: 'test',
  fullyParallel: false,
  workers: 1,
  forbidOnly: ON_CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ON_CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  projects: [
    {
      name: 'e2e-owner',
      testMatch: 'e2e/**/*.owner.spec.ts',
      dependencies: ['e2e-rep'],
      use: { baseURL: 'http://localhost:18787' },
    },
    {
      name: 'e2e-rep',
      testMatch: 'e2e/**/*.rep.spec.ts',
      use: { baseURL: 'http://localhost:18789' },
    },
    {
      name: 'e2e-admin',
      testMatch: 'e2e/**/*.admin.spec.ts',
      dependencies: ['e2e-public'],
      use: { baseURL: 'http://localhost:18788' },
    },
    {
      name: 'e2e-public',
      testMatch: 'e2e/**/*.public.spec.ts',
      dependencies: ['e2e-owner'],
      use: { baseURL: 'http://localhost:18789' },
    },
    {
      name: 'e2e-site',
      testMatch: 'e2e/**/*.site.spec.ts',
      use: { baseURL: 'http://localhost:18790/shop-prospect-diagnosis/' },
    },
    {
      name: 'e2e-logs',
      testMatch: 'e2e/**/zz-logs.spec.ts',
      dependencies: ['e2e-owner', 'e2e-rep', 'e2e-admin', 'e2e-public'],
    },
    {
      name: 'pr',
      testMatch: 'pr-*/**/*.spec.ts',
      use: { baseURL: process.env['E2E_PR_BASE_URL'] ?? 'http://localhost:18787' },
    },
  ],
  webServer: [
    {
      command: serverCommand('owner', 'wrangler.toml', 18787, 9331, '--var DEV_AUTH_AS:owner --var SITE_BASE_URL:http://localhost:18790/shop-prospect-diagnosis', true),
      url: 'http://localhost:18787/login',
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command: serverCommand('rep', 'wrangler.toml', 18789, 9332, '--var DEV_AUTH_AS:rep --var SITE_BASE_URL:http://localhost:18790/shop-prospect-diagnosis', false),
      url: 'http://localhost:18789/login',
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command: serverCommand('admin', 'wrangler.admin.toml', 18788, 9333, '', false),
      url: 'http://localhost:18788/stops',
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      // The static site Worker has no D1 and no variables, so it needs no setup. A stale .wrangler/e2e/site-public
      // stops the build with SITE_OUT_STALE: move that folder to DELETE/ and rerun.
      command: `mkdir -p ${E2E_DIR} && node scripts/build-site.mjs --out ${E2E_DIR}/site-public --identity development && npx wrangler dev -c wrangler.site.toml --assets ${E2E_DIR}/site-public --port 18790 --inspector-port 9334 2>&1 | tee ${E2E_DIR}/site.log`,
      url: 'http://localhost:18790/shop-prospect-diagnosis/',
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
});
