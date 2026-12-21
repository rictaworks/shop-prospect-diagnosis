import type { Browser, Page } from '@playwright/test';
import {
  createEligibleLead,
  dayFromNowJst,
  expect,
  runId,
  sendCleanMessage,
  stateBadge,
  test,
  WORKSPACE_PATH,
} from './support';
import { identity } from './site-identity';

// Public stop page (requirements 10, 14.3). The Rep server (port 18789) serves the page. The Owner server
// shares the database, so the Owner's dashboard is read through a second browser context.
const ID = runId();
const OWNER_BASE = 'http://localhost:18787';

/** Writes a draft by hand and returns the stop-page path (with the token) found in the message. */
async function stopPathOf(page: Page, leadPath: string): Promise<string> {
  await page.goto(leadPath);
  await page.getByRole('button', { name: 'Write by hand' }).click();
  const body = await page.locator('#draft-text').inputValue();
  const found = /\/opt-out\?token=([A-Za-z0-9_-]+)/.exec(body);
  expect(found, 'the draft carries the stop page link').not.toBeNull();
  return `/opt-out?token=${found?.[1] ?? ''}`;
}

async function markSent(page: Page, leadPath: string): Promise<void> {
  await page.goto(leadPath);
  // The same draft is edited (the stop link with its token is kept), so the path from stopPathOf stays valid.
  await sendCleanMessage(page);
}

// Only the hidden token field (the visitor's own input echoed back) and the CSP nonce may differ between pages.
function normalise(html: string): string {
  return html.replace(/name="token" value="[^"]*"/g, 'name="token" value=""').replace(/nonce="[^"]*"/g, 'nonce=""');
}

test('the stop page is a bare public page: heading, one button, no name, contact or reason field, no app navigation', async ({ page, global }) => {
  const leadPath = await createEligibleLead(page, `Opt ${ID}`, `opt${ID}.example.jp`);
  const path = await stopPathOf(page, leadPath);
  const response = await page.goto(path);
  expect(response?.headers()['cache-control']).toContain('no-store');
  await expect(page.getByRole('heading', { name: 'Stop contact' })).toBeVisible();
  await expect(page.getByText('No name, contact details or reason is needed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop contact' })).toBeVisible();
  await expect(page.locator('input:not([type=hidden]), textarea, select')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: identity.contactEmail })).toBeVisible();
});

test('an unknown or malformed token renders exactly the same page as a valid one', async ({ page, request, global }) => {
  const leadPath = await createEligibleLead(page, `Same ${ID}`, `same${ID}.example.jp`);
  const path = await stopPathOf(page, leadPath);
  const unknown = 'Zz9_unknownTokenValue0123456789abcdefghijk';
  const valid = await request.get(path);
  const guess = await request.get(`/opt-out?token=${unknown}`);
  const malformed = await request.get('/opt-out?token=short');
  const empty = await request.get('/opt-out');
  expect(valid.status()).toBe(200);
  for (const other of [guess, malformed, empty]) expect(other.status()).toBe(200);
  const validHtml = normalise(await valid.text());
  expect(normalise(await guess.text())).toBe(validHtml);
  expect(normalise(await malformed.text())).toBe(validHtml);
  expect(normalise(await empty.text())).toBe(validHtml);
});

test('submitting an unknown token shows the same "Stop request received" page and changes nothing', async ({ page, global }) => {
  await page.goto('/opt-out?token=Zz9_unknownTokenValue0123456789abcdefghijk');
  await page.getByRole('button', { name: 'Stop contact' }).click();
  await expect(page.getByRole('heading', { name: 'Stop request received' })).toBeVisible();
  await expect(page.getByText('The sender will not contact your store again. You can close this page.')).toBeVisible();
});

test('a valid stop request stops the lead, goes on the stop list, is idempotent, and notifies the Rep and the Owner', async ({
  page,
  browser,
  global,
}) => {
  const name = `Stopme ${ID}`;
  const host = `stopme${ID}.example.jp`;
  const leadPath = await createEligibleLead(page, name, host);
  const path = await stopPathOf(page, leadPath);
  await markSent(page, leadPath);

  const publicPage = await page.context().newPage();
  await publicPage.goto(path);
  await publicPage.getByRole('button', { name: 'Stop contact' }).click();
  await expect(publicPage.getByRole('heading', { name: 'Stop request received' })).toBeVisible();
  // Same token again: still the same confirmation, nothing breaks.
  await publicPage.goto(path);
  await publicPage.getByRole('button', { name: 'Stop contact' }).click();
  await expect(publicPage.getByRole('heading', { name: 'Stop request received' })).toBeVisible();
  await publicPage.close();

  await page.goto(leadPath);
  await expect(stateBadge(page)).toHaveText('Stopped');
  await expect(page.getByText('Stopped by the Store from the stop page').first()).toBeVisible();

  // The store is on the stop list: no rep can register it again.
  await page.goto(`${WORKSPACE_PATH}/leads/new`);
  await page.locator('#ownSiteUrl').fill(`https://${host}/`);
  await page.locator('#tradeName').fill(`Again ${ID}`);
  await page.locator('#municipality').fill('Setagaya');
  await page.getByRole('button', { name: 'Register store' }).click();
  await expect(page.getByText('This store is on the stop list of this workspace, so it cannot be registered.')).toBeVisible();

  // The Rep is told in the app and can mark the notice as read.
  await page.goto(`${WORKSPACE_PATH}/dashboard`);
  const notice = page.getByRole('row').filter({ hasText: 'Stop request received' }).first();
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Mark as read' }).click();

  await expectOwnerNotified(browser, 'Stop request received');
});

test('a stop request for a lead with a set meeting also tells the Rep to cancel the meeting', async ({ page, browser, global }) => {
  const leadPath = await createEligibleLead(page, `Meet ${ID}`, `meet${ID}.example.jp`);
  const path = await stopPathOf(page, leadPath);
  await markSent(page, leadPath);
  await page.getByRole('radio', { name: /Interested/ }).first().check();
  await page.getByRole('button', { name: 'Confirm choice' }).first().click();
  await page.locator('#meeting-date').first().fill(dayFromNowJst(6));
  await page.getByRole('button', { name: 'Set meeting' }).first().click();
  await expect(stateBadge(page)).toHaveText('Meeting set');

  const publicPage = await page.context().newPage();
  await publicPage.goto(path);
  await publicPage.getByRole('button', { name: 'Stop contact' }).click();
  await expect(publicPage.getByRole('heading', { name: 'Stop request received' })).toBeVisible();
  await publicPage.close();

  await page.goto(leadPath);
  await expect(stateBadge(page)).toHaveText('Stopped');
  await page.goto(`${WORKSPACE_PATH}/dashboard`);
  await expect(page.getByText('Meeting cancelled after a stop request').first()).toBeVisible();
  // Per requirements 6.3 only the Rep is told to cancel the meeting; the Owner gets the stop notice.
  await expectOwnerNotified(browser, 'Stop request received');
});

async function expectOwnerNotified(browser: Browser, text: string): Promise<void> {
  const context = await browser.newContext({ baseURL: OWNER_BASE });
  const owner = await context.newPage();
  await owner.goto(`${WORKSPACE_PATH}/dashboard`);
  await expect(owner.getByText(text).first()).toBeVisible();
  await context.close();
}
