// User test for issue #111 (static site skeleton). Start the servers first:
//   1. npm run dev:site   (static site, http://localhost:8790)
//   2. npx wrangler dev -c wrangler.toml --var APP_ENV:development   (app, uses SITE_BASE_URL http://localhost:8790 by default)
//   3. npx playwright test test/pr-issue-111 --project=pr
// The app address defaults to E2E_PR_BASE_URL (http://localhost:18787); set SITE_URL for the site (default http://localhost:8790).
import { expect, test } from '@playwright/test';
import { TOP_PAGE_H1 } from '../e2e/support';

const SITE_URL = process.env['SITE_URL'] ?? 'http://localhost:8790';

test('the static site top page opens', async ({ page }) => {
  const response = await page.goto(`${SITE_URL}/`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
});

test('an unknown address shows the not-found page', async ({ page }) => {
  const response = await page.goto(`${SITE_URL}/no-such-page`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});

test('the app footer link opens the static site', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByRole('navigation', { name: 'Site pages' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
});
