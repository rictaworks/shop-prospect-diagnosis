import { expect, expectNoSidewaysScroll, test, WORKSPACE_PATH } from './support';

// Phone width (issue #132), as the Owner: the Owner sees the widest form of Settings and Members.
test.use({ viewport: { width: 390, height: 844 } });

const SCREENS = [
  { screen: 'Leads list', path: `${WORKSPACE_PATH}/leads`, heading: 'Leads' },
  { screen: 'Lead detail', path: `${WORKSPACE_PATH}/leads/dev-lead-flow`, heading: 'Flow Shop' },
  { screen: 'workspace Settings', path: `${WORKSPACE_PATH}/settings`, heading: 'Settings' },
  { screen: 'Members', path: `${WORKSPACE_PATH}/members`, heading: 'Members' },
];

test.describe('390px screen (Owner)', () => {
  for (const { screen, path, heading } of SCREENS) {
    test(`${screen} does not scroll sideways`, async ({ page, global }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
      await expectNoSidewaysScroll(page);
    });
  }
});
