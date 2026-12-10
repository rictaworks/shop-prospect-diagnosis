import { expect, test, type Page } from '@playwright/test';

// User test for issue #17 (lead detail: message drafting, F5 result, mark as sent).
// Requires the dev server as the development Rep with seeded data (see README):
//   .dev.vars: APP_ENV=development and DEV_AUTH_AS=rep
//   npx wrangler d1 migrations apply shop-prospect-diagnosis --local && npm run dev:seed
//   npx wrangler dev (port 8787)
// No Gemini key is saved in the test browser, so the Gemini button must stop with a message and the message is written by hand.
// The seeded workspace id is "dev-workspace". Each run registers a new store with a unique name.

const WORKSPACE_ID = 'dev-workspace';
const ANSWERS: Record<string, string> = {
  E1: 'No', E2: 'No', E3: 'No', M2: 'Yes', M3: 'No', D1: 'Yes', D3: 'No', A1: 'Yes', A2: 'Yes', A3: 'Yes', R1: 'Yes',
};
const VALUES: Record<string, string> = { D2: '20', C1: '90', C2: '5', C3: '80, 100' };

function todayJst(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

/** Registers a store, opens its lead and saves a full eligible set of observations (primary issue: discovery). */
async function diagnosedLead(page: Page): Promise<{ name: string }> {
  const stamp = Date.now();
  const name = `Draft Shop ${stamp}`;
  const host = `shop-${stamp}.example.jp`;
  await page.goto(`/workspaces/${WORKSPACE_ID}/leads/new`);
  await page.getByLabel('Store website URL').fill(`https://${host}/`);
  await page.getByLabel('Store name').fill(name);
  await page.getByLabel('City or ward').fill('Shibuya');
  await page.getByRole('button', { name: 'Register store' }).click();
  await page.getByRole('link', { name }).click();

  const own = `https://${host}/about`;
  const maps = 'https://maps.google.com/?cid=1';
  const today = todayJst();
  for (const [item, answer] of Object.entries(ANSWERS)) {
    await page.getByRole('group', { name: new RegExp(`^${item} `) }).getByLabel(answer, { exact: true }).check();
  }
  await page.locator('#answer-M1').selectOption('store_site');
  for (const [item, value] of Object.entries(VALUES)) await page.locator(`#value-${item}`).fill(value);
  await page.locator('#value-D4').fill(today);
  for (const item of ['E1', 'E2', 'E3', 'M1', 'M2', 'M3', 'D1', 'D2', 'D3', 'D4', 'C1', 'C2', 'C3', 'A1', 'A2', 'A3', 'R1']) {
    const url = ['D2', 'C1', 'C2', 'C3'].includes(item) ? maps : item === 'D4' ? 'https://instagram.com/shop' : own;
    await page.locator(`#url-${item}`).fill(url);
    await page.locator(`#date-${item}`).fill(today);
  }
  await page.getByRole('button', { name: 'Save and diagnose' }).click();
  await expect(page.getByText('Observations saved and diagnosed.')).toBeVisible();
  return { name };
}

test('with no Gemini key the draft button stops with a message and nothing is created', async ({ page }) => {
  await diagnosedLead(page);
  await expect(page.getByRole('heading', { name: 'Message draft' })).toBeVisible();
  await expect(page.getByText('No message yet.')).toBeVisible();
  await page.getByLabel('Channel', { exact: true }).selectOption('contact_form');
  await page.getByRole('button', { name: 'Draft with Gemini' }).click();
  await expect(page.locator('#draft-status')).toContainText('No Gemini key or model is saved in this browser');
  await expect(page.getByText('No message yet.')).toBeVisible();
});

test('write by hand, see the checks fail and pass, mark as sent, and the message is locked', async ({ page }) => {
  const { name } = await diagnosedLead(page);
  await page.getByLabel('Channel', { exact: true }).selectOption('contact_form');
  await page.getByRole('button', { name: 'Write by hand' }).click();
  await expect(page.getByText('Starting text created.')).toBeVisible();
  const text = page.locator('#draft-text');
  const start = await text.inputValue();
  expect(start.split('\n')[0]).toBe(`${name} ご担当者様`);
  await expect(page.getByText('The app never sends messages.')).toBeVisible();

  // A phone number is refused by the checks, so the message cannot be marked as sent.
  await text.fill(`${start}\nCall 03-1234-5678.`);
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText('Message saved and checked.')).toBeVisible();
  await expect(page.getByText('Not ready to send')).toBeVisible();
  await expect(page.getByText('No phone numbers or email addresses')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark as sent' })).toBeDisabled();

  // A clean text passes, and the lead becomes Ready.
  await text.fill(start.replace('\n\n', '\n\nHello, we would like to help your store.\n\n'));
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText('Ready to send')).toBeVisible();
  await expect(page.locator('.state-badge')).toHaveText('Ready');

  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText('Marked as sent. The message is locked.')).toBeVisible();
  await expect(page.locator('.state-badge')).toHaveText('Contacted');
  await expect(page.getByText('can no longer be edited')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save and check' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark as sent' })).toHaveCount(0);
  await expect(page.locator('#draft-text')).toHaveAttribute('readonly', '');
});
