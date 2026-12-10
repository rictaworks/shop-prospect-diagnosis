import { expect, test } from '@playwright/test';

// User test for issue #18 (reply classification, stop flow, first-meeting brief and meeting records).
// Requires the dev server as the development Rep with seeded data (see README):
//   .dev.vars: APP_ENV=development and DEV_AUTH_AS=rep
//   npx wrangler d1 migrations apply shop-prospect-diagnosis --local && npm run dev:seed
//   npx wrangler dev (port 8787)
// Run npm run dev:seed again before each run: it puts dev-lead-flow (Contacted) and dev-lead-stop (MeetingSet) back.
// No Jev key is set in the browser, so the Jev call itself is not exercised here (it needs a personal key).

const WORKSPACE_ID = 'dev-workspace';
const FLOW_URL = `/workspaces/${WORKSPACE_ID}/leads/dev-lead-flow`;
const STOP_URL = `/workspaces/${WORKSPACE_ID}/leads/dev-lead-stop`;

function dayFromNowJst(days: number): string {
  const day = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(day);
}

test('without a Jev key the page says so and offers hand classification; nothing is classified', async ({ page }) => {
  await page.goto(FLOW_URL);
  await expect(page.getByRole('heading', { name: 'Reply', exact: true })).toBeVisible();
  await page.getByLabel("Paste the store's reply").fill('Thank you, please send more details.');
  await page.getByRole('button', { name: 'Classify with Jev' }).click();
  await expect(page.getByText('The Jev key is not set in this browser.')).toBeVisible();
  await expect(page.getByText('Contacted').first()).toBeVisible();
  // The pasted text stays only in this browser box; the page never shows a price.
  await expect(page.getByText(/\$\d|JPY/)).toHaveCount(0);
});

test('the Rep must choose; choosing Interested moves the lead to Engaged', async ({ page }) => {
  await page.goto(FLOW_URL);
  const choose = page.getByRole('button', { name: 'Confirm choice' });
  // Nothing is preselected, so the browser refuses to submit without a choice.
  await expect(page.getByRole('radio', { name: /Interested/ })).not.toBeChecked();
  await choose.click();
  await expect(page).toHaveURL(new RegExp(`${FLOW_URL}$`));
  await page.getByRole('radio', { name: /Interested/ }).check();
  await choose.click();
  await expect(page.getByText('Your decision was saved.')).toBeVisible();
  await expect(page.locator('.state-badge')).toHaveText('Engaged');
  // The History panel lists the hand classification and the reply, as dated rows without any reply text.
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(page.getByText('Reply classified by hand: Interested')).toBeVisible();
});

test('the meeting brief is shown and the meeting is recorded by selection only', async ({ page }) => {
  await page.goto(FLOW_URL);
  await expect(page.getByRole('heading', { name: 'Meeting brief' })).toBeVisible();
  await expect(page.getByText('Confirm in the meeting')).toBeVisible();
  await expect(page.getByText('Decision maker')).toBeVisible();
  await expect(page.getByText('Discovery').first()).toBeVisible();
  // No free-text field in the meeting section.
  await expect(page.locator('#meeting-heading').locator('xpath=ancestor::section').locator('textarea')).toHaveCount(0);

  await page.getByLabel('Meeting date').fill(dayFromNowJst(7));
  await page.getByRole('button', { name: 'Set meeting' }).click();
  await expect(page.getByText('The meeting date was saved.')).toBeVisible();
  await expect(page.locator('.state-badge')).toHaveText('Meeting set');

  await page.getByRole('button', { name: 'Mark as held' }).click();
  await expect(page.locator('.state-badge')).toHaveText('Meeting done');

  await page.getByRole('radio', { name: 'Won' }).check();
  await page.getByRole('button', { name: 'Save result' }).click();
  await expect(page.getByText('The meeting result was saved.')).toBeVisible();
  await expect(page.locator('.state-badge')).toHaveText('Won');
});

test('stopping a lead with a set meeting needs a confirmation tick and ends in Stopped', async ({ page }) => {
  await page.goto(STOP_URL);
  await expect(page.locator('.state-badge')).toHaveText('Meeting set');
  await expect(page.getByText('A meeting is set. Stopping tells you and the Owners to cancel it first.')).toBeVisible();
  await page.getByRole('button', { name: 'Stop contact' }).click();
  await expect(page).toHaveURL(new RegExp(`${STOP_URL}$`));
  await page.getByLabel('I confirm that this store must not be contacted again').check();
  await page.getByRole('button', { name: 'Stop contact' }).click();
  await expect(page.getByText('Contact with this store was stopped and the store is on the stop list.')).toBeVisible();
  await expect(page.locator('.state-badge')).toHaveText('Stopped');
});
