import { expect, test } from '@playwright/test';

// User test for issue #9. Requires the dev server: APP_ENV=development npx wrangler dev (port 8787).
// Any unknown address shows the shared layout and the "Page not found" page.

test('an unknown address shows the shared layout with the four sidebar items (outside a workspace the list links go to the workspace picker)', async ({ page }) => {
  const response = await page.goto('/this-page-does-not-exist');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(['Dashboard', 'Leads', 'Weekly report', 'Settings']);
  await expect(nav.getByRole('link', { name: 'Leads' })).toHaveAttribute('href', '/workspaces');
});

test('development mode shows the development user and a request ID', async ({ page }) => {
  await page.goto('/this-page-does-not-exist');
  await expect(page.getByText('Development user')).toBeVisible();
  await expect(page.locator('.request-id code')).toHaveText(/^[0-9a-f-]{36}$/);
});

test('the page uses the navy sidebar and light background from the design', async ({ page }) => {
  await page.goto('/this-page-does-not-exist');
  const sidebar = page.getByRole('navigation', { name: 'Main' });
  await expect(sidebar).toHaveCSS('background-color', 'rgb(10, 22, 40)');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 250)');
});

test('the back button leads to the dashboard address', async ({ page }) => {
  await page.goto('/this-page-does-not-exist');
  await expect(page.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute('href', '/dashboard');
});
