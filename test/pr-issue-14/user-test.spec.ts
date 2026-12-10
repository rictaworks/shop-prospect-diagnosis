import { expect, test } from '@playwright/test';

// User test for issue #14 (Settings screen).
// Requires the dev server: APP_ENV=development npx wrangler dev (port 8787).
// In development the dev bypass user is signed in, so no Google account is needed.

test('the Settings page shows the Owner sections and the personal AI keys', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Service definition' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Sender profile' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Banned phrases' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Personal: AI keys' })).toBeVisible();
});

test('saving a Gemini key stays in this browser and shows as saved', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Gemini API key').fill('test-key-not-real');
  await page.getByRole('button', { name: 'Save in this browser' }).click();
  await expect(page.getByText('Saved in this browser.')).toBeVisible();
  await expect(page.locator('[data-provider-status="gemini"]')).toHaveText('Saved in this browser');
  // The key value is never shown again on the page.
  await expect(page.getByLabel('Gemini API key')).toHaveValue('');
});

test('clearing keys asks for confirmation first, then removes them', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Clear keys' }).click();
  await expect(page.getByText('Remove the saved keys and model name from this browser?')).toBeVisible();
  await page.getByRole('button', { name: 'Remove from this browser' }).click();
  await expect(page.getByText('Keys removed from this browser.')).toBeVisible();
  await expect(page.locator('[data-provider-status="gemini"]')).toHaveText('Not saved');
});
