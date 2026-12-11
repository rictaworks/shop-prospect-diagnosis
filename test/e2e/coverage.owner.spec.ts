import type { Browser, Page } from '@playwright/test';
import {
  createEligibleLead,
  expect,
  fillObservations,
  registerStore,
  runId,
  saveObservations,
  sendCleanMessage,
  stateBadge,
  test,
  WORKSPACE_PATH,
} from './support';

// Screens changed by issues 53-104 (issue 107), as the Owner. The Rep's part runs in a second browser context on the
// Rep server (port 18789); both servers share one database. The Owner page carries the global checks.
const ID = runId();
const REP_BASE = 'http://localhost:18789';

async function asRep<T>(browser: Browser, work: (rep: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ baseURL: REP_BASE });
  try {
    return await work(await context.newPage());
  } finally {
    await context.close();
  }
}

test('the Owner sees a reply classification the Rep confirmed as confirmed, never as confirmed by the viewer (issue 61)', async ({
  page,
  browser,
  global,
}) => {
  const leadPath = await asRep(browser, async (rep) => {
    const path = await createEligibleLead(rep, `Seen ${ID}`, `seen${ID}.example.jp`);
    await sendCleanMessage(rep);
    await rep.goto(path);
    await rep.getByRole('radio', { name: /Interested/ }).first().check();
    await rep.getByRole('button', { name: 'Confirm choice' }).first().click();
    await expect(stateBadge(rep)).toHaveText('Engaged');
    return path;
  });
  await page.goto(leadPath);
  await expect(stateBadge(page)).toHaveText('Engaged');
  const reply = page.locator('#reply-heading').locator('xpath=ancestor::section[1]');
  await expect(reply).toContainText('Human confirmation');
  await expect(reply).toContainText('Confirmed');
  await expect(reply).not.toContainText(/by you/i);
  await expect(page.getByRole('button', { name: 'Confirm choice' })).toHaveCount(0);
});

test('turning an axis off and on in the service definition moves its lead to Not a fit and back to Candidate (issue 62)', async ({
  page,
  browser,
  global,
}) => {
  // A lead whose only assessable axis is Choice (C2 alone, issue 54).
  const leadPath = await asRep(browser, async (rep) => {
    const host = `axis${ID}.example.jp`;
    const path = await registerStore(rep, { host, name: `Axis ${ID}` });
    await fillObservations(rep, `https://${host}/`, { E1: 'no', E2: 'no', E3: 'no', M1: 'store_site', C2: '1' });
    await saveObservations(rep);
    await expect(rep.getByText('The primary issue fits this service.')).toBeVisible();
    return path;
  });
  await page.goto(leadPath);
  await expect(stateBadge(page)).toHaveText('Candidate');

  await page.goto('/settings');
  const description = await page.locator('#description_selection').inputValue();
  const priority = await page.locator('#priority_selection').inputValue();
  try {
    await page.locator('input[name=enabled_selection]').uncheck();
    await page.getByRole('button', { name: 'Save service definition' }).click();
    await expect(page.getByText('Service definition saved.', { exact: false })).toBeVisible();
    await page.goto(leadPath);
    await expect(stateBadge(page)).toHaveText('Not a fit');
    await expect(page.getByText('No axis this service solves can be assessed.')).toBeVisible();
  } finally {
    // Put the seeded definition back for the specs that follow.
    await page.goto('/settings');
    await page.locator('input[name=enabled_selection]').check();
    await page.locator('#priority_selection').fill(priority);
    await page.locator('#description_selection').fill(description);
    await page.getByRole('button', { name: 'Save service definition' }).click();
    await expect(page.getByText('Service definition saved.', { exact: false })).toBeVisible();
  }
  await page.goto(leadPath);
  await expect(stateBadge(page)).toHaveText('Candidate');
  await expect(page.getByText('The primary issue fits this service.')).toBeVisible();
});

test('the Owner opens a confirmed report of a past week through the Rep and week selector', async ({ page, browser, global }) => {
  // A Monday in 2010-2014 picked from the run id, so warm runs use a week nobody confirmed yet.
  const day = new Date(Date.UTC(2010, 0, 4) + (Number.parseInt(ID, 36) % 260) * 7 * 86_400_000).toISOString().slice(0, 10);
  await asRep(browser, async (rep) => {
    await rep.goto(`${WORKSPACE_PATH}/weekly-report?week=${day}`);
    const confirm = rep.getByRole('button', { name: 'Confirm report' });
    if ((await confirm.count()) > 0) await confirm.click();
    await expect(rep.getByText('Confirmed: visible to the owner')).toBeVisible();
  });
  await page.goto(`${WORKSPACE_PATH}/weekly-report?rep=development-rep&week=${day}`);
  await expect(page.getByText(new RegExp(`Week of ${day} - `))).toBeVisible();
  await expect(page.getByText('Confirmed: visible to the owner')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pipeline' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate summary' })).toHaveCount(0);
});
