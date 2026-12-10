// User test for issue #23 (admin Worker). Run against the admin dev server:
//   1. Start with APP_ENV=development via --var (no .dev.vars needed).
//   2. Apply migrations locally: npx wrangler d1 migrations apply shop-prospect-diagnosis --local --config wrangler.admin.toml
//   3. npx wrangler dev -c wrangler.admin.toml --var APP_ENV:development --port 8788
//   4. npx playwright test test/pr-issue-23
import { expect, test } from '@playwright/test';

const ADMIN_BASE_URL = process.env['ADMIN_BASE_URL'] ?? 'http://localhost:8788';

test.use({ baseURL: ADMIN_BASE_URL });

test('stop audit page shows totals and the daily table', async ({ page }) => {
  const response = await page.goto('/stops');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Totals by source' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entries by day (JST)' })).toBeVisible();
  await expect(page.getByText('Stop request page').first()).toBeVisible();
  await expect(page.getByText('Reply classification').first()).toBeVisible();
});

test('incident lookup rejects a malformed request ID', async ({ request }) => {
  const response = await request.get('/incidents?requestId=../secret');
  expect(response.status()).toBe(400);
});

test('incident lookup reports an explicit 503 when the log source is not configured', async ({ request }) => {
  const response = await request.get('/incidents?requestId=req-00000001');
  expect(response.status()).toBe(503);
});

test('admin pages offer no write forms', async ({ page }) => {
  await page.goto('/stops');
  await expect(page.locator('form[method="post" i]')).toHaveCount(0);
});
