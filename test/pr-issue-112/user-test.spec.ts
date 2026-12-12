// User test for issue #112 (public site pages). Start the servers first:
//   1. npm run dev:site   (static site, http://localhost:8790; its Sign in button points at http://localhost:8787/login)
//   2. npx wrangler dev -c wrangler.toml --var APP_ENV:development   (app, http://localhost:8787, links to the site on 8790)
//   3. npx playwright test test/pr-issue-112 --project=pr   with E2E_PR_BASE_URL=http://localhost:8787
// Set SITE_URL for the site (default http://localhost:8790).
import { expect, test } from '@playwright/test';
import { TOP_PAGE_H1 } from '../e2e/support';

const SITE_URL = process.env['SITE_URL'] ?? 'http://localhost:8790';
const NAV = [
  { name: 'Terms of Use', path: '/terms/' },
  { name: 'Privacy Policy', path: '/privacy/' },
  { name: 'Operator', path: '/operator/' },
  { name: 'AI Use', path: '/ai/' },
];

test('the top page opens and the navigation opens every page', async ({ page }) => {
  await page.goto(`${SITE_URL}/`);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
  for (const entry of NAV) {
    await page.goto(`${SITE_URL}/`);
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: entry.name }).click();
    await expect(page).toHaveURL(`${SITE_URL}${entry.path}`);
    await expect(page.getByRole('heading', { level: 1, name: entry.name })).toBeVisible();
  }
});

test('the Sign in with Google button opens the app', async ({ page }) => {
  await page.goto(`${SITE_URL}/`);
  await page.getByRole('main').getByRole('link', { name: 'Sign in with Google' }).click();
  await expect(page).toHaveURL(/\/login$|\/workspaces/);
});

test('the app footer links to the site pages', async ({ page }) => {
  await page.goto('/workspaces');
  const nav = page.getByRole('navigation', { name: 'Site pages' });
  for (const name of ['Home', 'Terms of Use', 'Privacy Policy', 'Operator']) await expect(nav.getByRole('link', { name })).toBeVisible();
  await nav.getByRole('link', { name: 'Privacy Policy' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
});
