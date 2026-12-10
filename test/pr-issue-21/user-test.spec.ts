import { expect, test } from '@playwright/test';

// User test for issue #21 (opt-out page, F10). Requires the dev server:
//   APP_ENV=development npx wrangler dev   (port 8787)
// and a lead whose opt-out link is known. Set OPT_OUT_TOKEN to a token seeded for a test lead
// (its hash stored in leads.optout_token_hash). Without it the tests are skipped.
// The page is public: no login. Turnstile is shown; in development the server accepts the check
// only when TURNSTILE_SECRET_KEY is not configured.

const TOKEN = process.env.OPT_OUT_TOKEN;
const OPT_OUT_PATH = `/opt-out?token=${TOKEN ?? ''}`;

test.skip(TOKEN === undefined, 'Set OPT_OUT_TOKEN to a seeded test lead token');

test('the stop page opens without a login and has only the stop button as input', async ({ page }) => {
  const response = await page.goto(OPT_OUT_PATH);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Stop contact' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop contact' })).toBeVisible();
  // No name, contact or reason fields.
  await expect(page.locator('input[type="text"], input[type="email"], input[type="tel"], textarea, select')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'info@rictaworks.jp' })).toHaveAttribute('href', 'mailto:info@rictaworks.jp');
});

test('the page uses the design colours: navy header, light background, orange button', async ({ page }) => {
  await page.goto(OPT_OUT_PATH);
  await expect(page.locator('.header')).toHaveCSS('background-color', 'rgb(10, 22, 40)');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 250)');
  await expect(page.getByRole('button', { name: 'Stop contact' })).toHaveCSS('background-color', 'rgb(244, 124, 32)');
});

test('pressing the stop button shows the received message, and pressing it again shows the same message', async ({ page }) => {
  await page.goto(OPT_OUT_PATH);
  await page.getByRole('button', { name: 'Stop contact' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Stop request received' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('You can close this page.');

  // Second submission of the same link: the same message, nothing new is stored.
  await page.goto(OPT_OUT_PATH);
  await page.getByRole('button', { name: 'Stop contact' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Stop request received' })).toBeVisible();
});

test('a link with an unknown token shows the same received message', async ({ page }) => {
  await page.goto('/opt-out?token=abcdefghijklmnopqrstuv');
  await page.getByRole('button', { name: 'Stop contact' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Stop request received' })).toBeVisible();
});
