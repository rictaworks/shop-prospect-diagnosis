import { expect, test } from './support';

// The app links to the static site through SITE_BASE_URL (issue #111). The Rep server runs with
// SITE_BASE_URL=http://localhost:18790 (playwright.config.ts).
test('the app footer links to the static site top and the link opens it', async ({ page }) => {
  await page.goto('/workspaces');
  const link = page.getByRole('navigation', { name: 'About this service' }).getByRole('link', { name: 'About' });
  await expect(link).toHaveAttribute('href', 'http://localhost:18790/');
  await link.click();
  await expect(page).toHaveURL('http://localhost:18790/');
  await expect(page.getByRole('heading', { level: 1, name: 'Prospect Diagnosis' })).toBeVisible();
});
