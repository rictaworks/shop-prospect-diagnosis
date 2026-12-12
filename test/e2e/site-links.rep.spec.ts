import { TOP_PAGE_H1, expect, test } from './support';

// The app links to the static site through SITE_BASE_URL (issues #111 and #112). The Rep server runs with
// SITE_BASE_URL=http://localhost:18790 (playwright.config.ts).
const SITE = 'http://localhost:18790';

test('the app footer links to the site top, Terms, Privacy and Operator pages', async ({ page }) => {
  await page.goto('/workspaces');
  const nav = page.getByRole('navigation', { name: 'Site pages' });
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `${SITE}/`);
  await expect(nav.getByRole('link', { name: 'Terms of Use' })).toHaveAttribute('href', `${SITE}/terms/`);
  await expect(nav.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', `${SITE}/privacy/`);
  await expect(nav.getByRole('link', { name: 'Operator' })).toHaveAttribute('href', `${SITE}/operator/`);
});

test('the Terms link in the app footer opens the site page', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByRole('navigation', { name: 'Site pages' }).getByRole('link', { name: 'Terms of Use' }).click();
  await expect(page).toHaveURL(`${SITE}/terms/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of Use' })).toBeVisible();
});

test('the Home link in the app footer opens the site top page', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByRole('navigation', { name: 'Site pages' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(`${SITE}/`);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
});
