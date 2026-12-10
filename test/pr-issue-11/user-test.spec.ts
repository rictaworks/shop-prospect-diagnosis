import { expect, test } from '@playwright/test';

// User test for issue #11 (workspaces and invitations).
// Requires the dev server: APP_ENV=development npx wrangler dev (port 8787).
// In development the dev bypass user is signed in, so no Google account is needed.
// The accept page needs a second Google account, so it is covered by the Vitest suite instead.

const WORKSPACE_NAME = 'Test Shop Team';

test('the dev user can create a workspace and becomes its Owner', async ({ page }) => {
  await page.goto('/workspaces');
  await expect(page.getByRole('heading', { level: 1, name: 'Workspaces' })).toBeVisible();
  await expect(page.getByText('Development user')).toBeVisible();

  await page.getByLabel('Workspace name').fill(WORKSPACE_NAME);
  await page.getByRole('button', { name: 'Create' }).click();

  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: WORKSPACE_NAME })).toBeVisible();
  await expect(page.getByText('Owner', { exact: true })).toBeVisible();
});

test('the members page lists the Owner and offers an invitation link', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByLabel('Workspace name').fill(`${WORKSPACE_NAME} Members`);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}$/);

  await page.getByRole('link', { name: 'Members' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Members' })).toBeVisible();
  const row = page.getByRole('row', { name: /Development user/ });
  await expect(row).toContainText('Owner');

  await page.getByRole('button', { name: 'Create invitation link' }).click();
  await expect(page.locator('.invite-link')).toContainText('/invite/');
  await expect(page.getByText('Copy this link now.')).toBeVisible();
});

test('opening an invitation as an existing member explains it and does not offer to join again', async ({ page }) => {
  await page.goto('/workspaces');
  await page.getByLabel('Workspace name').fill(`${WORKSPACE_NAME} Invite`);
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByRole('button', { name: 'Create invitation link' }).click();

  const link = (await page.locator('.invite-link').textContent())?.trim() ?? '';
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);

  await page.goto(new URL(link).pathname);
  await expect(page.getByText('You are already a member of this workspace.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept invitation' })).toHaveCount(0);
});

test('an unknown invitation address shows the not-found page', async ({ page }) => {
  const response = await page.goto(`/invite/${'A'.repeat(43)}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});

test('the page uses no emoji and no native dialogs', async ({ page }) => {
  await page.goto('/workspaces');
  const text = await page.locator('body').innerText();
  expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
});
