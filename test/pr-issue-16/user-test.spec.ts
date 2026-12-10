import { expect, test } from '@playwright/test';

// User test for issue #16 (lead detail: observations, eligibility, diagnosis and contact channels).
// Requires the dev server as the development Rep with seeded data (see README):
//   .dev.vars: APP_ENV=development and DEV_AUTH_AS=rep
//   npx wrangler d1 migrations apply shop-prospect-diagnosis --local && npm run dev:seed
//   npx wrangler dev (port 8787)
// The seeded workspace id is "dev-workspace". Each run registers a new store with a unique name.

const WORKSPACE_ID = 'dev-workspace';
const UNKNOWN_LEAD_ID = '00000000-0000-4000-8000-000000000000';

function todayJst(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

async function registerStore(page: import('@playwright/test').Page): Promise<{ name: string; host: string; leadUrl: string }> {
  const stamp = Date.now();
  const name = `Lead Detail Shop ${stamp}`;
  const host = `shop-${stamp}.example.jp`;
  await page.goto(`/workspaces/${WORKSPACE_ID}/leads/new`);
  await page.getByLabel('Store website URL').fill(`https://${host}/`);
  await page.getByLabel('Store name').fill(name);
  await page.getByLabel('City or ward').fill('Shibuya');
  await page.getByRole('button', { name: 'Register store' }).click();
  await expect(page).toHaveURL(/\/leads\?registered=1/);
  await page.getByRole('link', { name }).click();
  await expect(page).toHaveURL(new RegExp(`/workspaces/${WORKSPACE_ID}/leads/[0-9a-f-]{36}$`));
  return { name, host, leadUrl: page.url() };
}

test('a lead address that does not exist shows the Page not found message', async ({ page }) => {
  const response = await page.goto(`/workspaces/${WORKSPACE_ID}/leads/${UNKNOWN_LEAD_ID}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByText('Page not found')).toBeVisible();
});

test('a lead of an unknown workspace is not shown', async ({ page }) => {
  const response = await page.goto(`/workspaces/${UNKNOWN_LEAD_ID}/leads/${UNKNOWN_LEAD_ID}`);
  expect(response?.status()).toBe(404);
});

test('the Rep opens a lead from the list, saves observations and sees the judgement', async ({ page }) => {
  const { host } = await registerStore(page);
  await expect(page.getByRole('heading', { name: 'Observations' })).toBeVisible();
  await expect(page.getByText('Unconfirmed is never treated as No.')).toBeVisible();

  // E1 answered "No" with an evidence URL on the store's own site and today's date.
  await page.getByRole('group', { name: /E1/ }).getByLabel('No', { exact: true }).check();
  await page.locator('#url-E1').fill(`https://${host}/about`);
  await page.locator('#date-E1').fill(todayJst());
  await page.getByRole('button', { name: 'Save and diagnose' }).click();

  await expect(page.getByText('Observations saved and diagnosed.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Eligibility' }).first()).toBeVisible();
  await expect(page.locator('#url-E1')).toHaveValue(`https://${host}/about`);
  // Items left unconfirmed stay unconfirmed: the lead is held for confirmation, not judged as No.
  await expect(page.getByText('On hold').first()).toBeVisible();
});

test('an observation with a URL outside store, maps, booking and social pages is rejected', async ({ page }) => {
  const { leadUrl } = await registerStore(page);
  await page.getByRole('group', { name: /E1/ }).getByLabel('No', { exact: true }).check();
  await page.locator('#url-E1').fill('https://evil.example.net/page');
  await page.locator('#date-E1').fill(todayJst());
  await page.getByRole('button', { name: 'Save and diagnose' }).click();
  await expect(page.getByRole('alert')).toContainText('could not be saved');
  // The form is shown again on the same page (the POST address), with the errors; nothing was saved.
  await expect(page).toHaveURL(new RegExp(`${leadUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/observations)?$`));
  await expect(page.getByText('Observations saved and diagnosed.')).toHaveCount(0);
});
