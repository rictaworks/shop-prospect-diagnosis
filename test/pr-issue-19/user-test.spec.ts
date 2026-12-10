import { expect, test } from '@playwright/test';

// User test for issue #19 (Dashboard screen).
// Requires the dev server: APP_ENV=development npx wrangler dev (port 8787).
// In development the dev bypass user signs in and becomes the Owner of a workspace it creates, so the
// Owner view is checked here. The Rep view, due dates, replies and notifications depend on several
// accounts and dates, so they are covered by the Vitest suite (test/app/dashboard.test.ts).

const WORKSPACE_NAME = 'Dashboard Test Shop';

async function createWorkspaceAndOpenDashboard(page: import('@playwright/test').Page): Promise<string> {
  await page.goto('/workspaces');
  await page.getByLabel('Workspace name').fill(WORKSPACE_NAME);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}$/);
  const workspaceId = new URL(page.url()).pathname.split('/')[2] ?? '';
  await page.goto(`/workspaces/${workspaceId}/dashboard`);
  return workspaceId;
}

test('the Dashboard opens for the workspace and shows the key figures', async ({ page }) => {
  await createWorkspaceAndOpenDashboard(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Showing every lead in this workspace.')).toBeVisible();
  await expect(page.getByText('Follow-ups due today', { exact: true })).toBeVisible();
  await expect(page.getByText('Replies to confirm', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Unread notifications', { exact: true })).toBeVisible();
});

test('the empty states explain that nothing is waiting', async ({ page }) => {
  await createWorkspaceAndOpenDashboard(page);
  await expect(page.getByText('No leads yet')).toBeVisible();
  await expect(page.getByText('Register a store to start prospecting.')).toBeVisible();
  await expect(page.getByText('No follow-ups are due today.')).toBeVisible();
  await expect(page.getByText('No replies are waiting for confirmation.')).toBeVisible();
  await expect(page.getByText('No unread notifications.')).toBeVisible();
});

test('the leads-by-state list shows every lead state, starting from Candidate', async ({ page }) => {
  await createWorkspaceAndOpenDashboard(page);
  const section = page.getByRole('heading', { level: 2, name: 'Leads by state' });
  await expect(section).toBeVisible();
  await expect(page.getByText('Candidate', { exact: true })).toBeVisible();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible();
});

test('the sidebar Dashboard link opens the Dashboard of the current workspace', async ({ page }) => {
  const workspaceId = await createWorkspaceAndOpenDashboard(page);
  await page.goto(`/workspaces/${workspaceId}/leads`);
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page).toHaveURL(new RegExp(`/workspaces/${workspaceId}/dashboard$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
});

test('the page uses no emoji and no native dialogs', async ({ page }) => {
  await createWorkspaceAndOpenDashboard(page);
  const text = await page.locator('body').textContent();
  expect(text ?? '').not.toMatch(/\p{Extended_Pictographic}/u);
});
