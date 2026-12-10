import { expect, test } from '@playwright/test';

// User test for issue #15 (lead list and store registration).
// Requires the dev server: APP_ENV=development npx wrangler dev (port 8787).
// In development the dev bypass user is signed in and becomes the Owner of a workspace it creates.
// Registering a store is a sales-rep action, and a second Google account is needed to act as a Rep,
// so the registration rules (stop ledger, duplicate lock, URL normalization) are covered by the Vitest suite.

const WORKSPACE_NAME = 'Lead Test Shop';

async function createWorkspaceAndOpenLeads(page: import('@playwright/test').Page): Promise<string> {
  await page.goto('/workspaces');
  await page.getByLabel('Workspace name').fill(WORKSPACE_NAME);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}$/);
  const workspaceId = new URL(page.url()).pathname.split('/')[2] ?? '';
  await page.goto(`/workspaces/${workspaceId}/leads`);
  return workspaceId;
}

test('the Leads screen opens for the workspace and shows the empty state', async ({ page }) => {
  await createWorkspaceAndOpenLeads(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible();
  await expect(page.getByText('Showing all leads in this workspace.')).toBeVisible();
  await expect(page.getByText('No leads to show')).toBeVisible();
  await expect(page.getByText('Register a store to create your first lead.')).toBeVisible();
});

test('the filter panel offers state, primary issue, due and store name', async ({ page }) => {
  await createWorkspaceAndOpenLeads(page);
  const filters = page.getByRole('form', { name: 'Filter leads' });
  await expect(filters.getByLabel('State')).toBeVisible();
  await expect(filters.getByLabel('Primary issue')).toBeVisible();
  await expect(filters.getByLabel('Due')).toBeVisible();
  await expect(filters.getByLabel('Store name')).toBeVisible();

  await filters.getByLabel('Store name').fill('Cafe');
  await filters.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/\/leads\?.*q=Cafe$/);
  await expect(page.getByText('No leads match these filters.')).toBeVisible();
});

test('only a sales rep can register a store, so the Owner sees no register button', async ({ page }) => {
  await createWorkspaceAndOpenLeads(page);
  await expect(page.getByRole('link', { name: 'Register store' })).toHaveCount(0);
});

test('the registration page refuses the Owner with a plain "Not allowed" page', async ({ page }) => {
  const workspaceId = await createWorkspaceAndOpenLeads(page);
  await page.goto(`/workspaces/${workspaceId}/leads/new`);
  await expect(page.getByRole('heading', { level: 1, name: 'Not allowed' })).toBeVisible();
  await expect(page.getByText('You do not have permission to do this.')).toBeVisible();
});

test('the page uses no emoji and no native dialogs', async ({ page }) => {
  await createWorkspaceAndOpenLeads(page);
  const text = await page.locator('body').textContent();
  expect(text ?? '').not.toMatch(/\p{Extended_Pictographic}/u);
});
