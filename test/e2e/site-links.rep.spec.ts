import { TOP_PAGE_H1, expect, test } from './support';

// The app links to the static site through SITE_BASE_URL, the product page URL (issue #126). The Rep server runs
// with SITE_BASE_URL=http://localhost:18790/shop-prospect-diagnosis (playwright.config.ts).
const SITE = 'http://localhost:18790/shop-prospect-diagnosis';

test('the app footer links only to the product page and the manual', async ({ page }) => {
  await page.goto('/workspaces');
  const nav = page.getByRole('navigation', { name: 'Site pages' });
  await expect(nav.getByRole('link')).toHaveCount(2);
  await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `${SITE}/`);
  await expect(nav.getByRole('link', { name: 'Manual' })).toHaveAttribute('href', `${SITE}/manual/`);
  await expect(nav.getByRole('link', { name: 'Terms of Use' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Privacy Policy' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Operator' })).toHaveCount(0);
});

test('the Manual link in the app footer opens the manual', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByRole('navigation', { name: 'Site pages' }).getByRole('link', { name: 'Manual' }).click();
  await expect(page).toHaveURL(`${SITE}/manual/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
});

test('the Home link in the app footer opens the product page', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByRole('navigation', { name: 'Site pages' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(`${SITE}/`);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
});
