// User test for issue #132 (phone width, 390px): no page scrolls sideways; a wide table scrolls inside its own box.
// Playwright starts the servers of playwright.config.ts (or reuses running ones):
//   npx playwright test test/pr-issue-132 --project=pr
// The base URL is the Owner server (E2E_PR_BASE_URL, default http://localhost:18787); the Rep server is REP_BASE_URL
// (default http://localhost:18789). Both use the same seeded local D1.
import { expect, test } from '@playwright/test';
import { createEligibleLead, expectNoSidewaysScroll, runId, sendCleanMessage, WORKSPACE_PATH } from '../e2e/support';

const REP_BASE_URL = process.env['REP_BASE_URL'] ?? 'http://localhost:18789';

const SCREENS = [
  { screen: 'Leads list', path: `${WORKSPACE_PATH}/leads`, heading: 'Leads' },
  { screen: 'Lead detail', path: `${WORKSPACE_PATH}/leads/dev-lead-flow`, heading: 'Flow Shop' },
  { screen: 'workspace Settings', path: `${WORKSPACE_PATH}/settings`, heading: 'Settings' },
  { screen: 'Members', path: `${WORKSPACE_PATH}/members`, heading: 'Members' },
];

test.use({ viewport: { width: 390, height: 844 } });

test.describe('Owner on a phone-width screen', () => {
  for (const { screen, path, heading } of SCREENS) {
    test(`${screen}: no sideways page scroll, and the last column of every table can be reached`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
      await expectNoSidewaysScroll(page);
      const lastColumns = page.locator('table thead tr th:last-child');
      expect(await lastColumns.count()).toBeGreaterThan(0);
      for (const cell of await lastColumns.all()) {
        await cell.scrollIntoViewIfNeeded();
        await expect(cell).toBeInViewport();
      }
      await expectNoSidewaysScroll(page);
    });
  }
});

test.describe('Sales rep on a phone-width screen', () => {
  test.use({ baseURL: REP_BASE_URL });

  test('the lead page does not scroll sideways while writing a message and after it is sent', async ({ page }) => {
    const id = runId();
    await createEligibleLead(page, `Phone ${id}`, `phone${id}.example.jp`);
    await page.getByRole('button', { name: 'Write by hand' }).click();
    await expect(page.locator('#draft-text')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await sendCleanMessage(page);
    await expectNoSidewaysScroll(page);
  });

  test('the lead page with a meeting set does not scroll sideways', async ({ page }) => {
    await page.goto(`${WORKSPACE_PATH}/leads/dev-lead-stop`);
    await expect(page.getByRole('heading', { level: 1, name: 'Stop Shop', exact: true })).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});
