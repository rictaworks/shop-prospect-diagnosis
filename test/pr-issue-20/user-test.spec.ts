import { expect, test } from '@playwright/test';

// User test for issue #20 (weekly report, F9).
// Requires the dev server: APP_ENV=development npx wrangler dev (port 8787), migrations applied locally
// (npx wrangler d1 migrations apply shop-prospect-diagnosis --local).
// The dev bypass user is the Owner of a workspace it creates. Confirming a report and writing a summary need a
// Rep, who must join through a second Google account, so those paths are covered by the Vitest suite
// (test/app/weekly-report.test.ts) and by the manual steps in the pull request.

const WORKSPACE_NAME = 'Weekly Report Team';

async function createWorkspace(page: import('@playwright/test').Page): Promise<string> {
  await page.goto('/workspaces');
  await page.getByLabel('Workspace name').fill(WORKSPACE_NAME);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split('/')[2] ?? '';
}

test('the navigation links to the workspace-scoped weekly report', async ({ page }) => {
  const workspaceId = await createWorkspace(page);
  await page.goto(`/workspaces/${workspaceId}/weekly-report?rep=development-user`);
  await expect(page.getByRole('link', { name: 'Weekly report' })).toHaveAttribute(
    'href',
    `/workspaces/${workspaceId}/weekly-report`,
  );
});

test('an Owner sees no draft: without a confirmed report the page says so', async ({ page }) => {
  const workspaceId = await createWorkspace(page);
  const response = await page.goto(`/workspaces/${workspaceId}/weekly-report?week=2026-12-07&rep=development-user`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Weekly report' })).toBeVisible();
  await expect(page.getByText('No confirmed report for this week yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate summary' })).toHaveCount(0);
});

test('an Owner lands on the list of Reps and confirmed weeks', async ({ page }) => {
  const workspaceId = await createWorkspace(page);
  const response = await page.goto(`/workspaces/${workspaceId}/weekly-report`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Weekly report' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
});

test('a malformed week is refused and the page has no inline styles', async ({ page }) => {
  const workspaceId = await createWorkspace(page);
  const response = await page.goto(`/workspaces/${workspaceId}/weekly-report?week=2026-02-30&rep=development-user`);
  expect(response?.status()).toBe(400);
  await page.goto(`/workspaces/${workspaceId}/weekly-report?week=2026-12-07&rep=development-user`);
  await expect(page.locator('[style]')).toHaveCount(0);
});
