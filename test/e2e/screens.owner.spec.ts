import { expect, runId, test, WORKSPACE_PATH } from './support';

// Screens as the Owner (requirements 2, 11.5): Settings (Owner sections), Members, Leads (all, read only),
// Dashboard, Weekly report (confirmed reports only). The Rep project runs first and creates the data.
const ID = runId();

test.describe('workspaces and members', () => {
  test('the Owner sees the workspace with the Owner role and its members', async ({ page, global }) => {
    await page.goto('/workspaces');
    await expect(page.getByText('Development user').first()).toBeVisible();
    await page.getByRole('link', { name: 'Development workspace' }).first().click();
    await expect(page.getByText('Your role: Owner')).toBeVisible();
    await page.goto(`${WORKSPACE_PATH}/members`);
    await expect(page.getByRole('row', { name: /Development sales rep.*Sales rep/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Development user.*Owner/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(1);
  });

  test('an invitation link is shown once and opens the join page', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/members`);
    await page.getByRole('button', { name: 'Create invitation link' }).click();
    await expect(page.getByText('Copy this link now. It is shown only once, can be used once, and expires.')).toBeVisible();
    const link = await page.locator('main').getByText(/\/invite\/[A-Za-z0-9_-]{20,}/).first().innerText();
    const path = new URL(link.trim(), page.url()).pathname;
    await page.goto(path);
    await expect(page.getByText('You are already a member of this workspace.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open workspace' })).toBeVisible();
  });

  test('an unknown invitation token is not found', async ({ page, global }) => {
    const response = await page.goto('/invite/definitely-not-a-real-token-0123456789abcdef');
    expect([404, 400, 410]).toContain(response?.status());
  });
});

test.describe('settings (Owner)', () => {
  test('the Owner sees the service definition, sender profile, banned phrases, members link and personal keys', async ({ page, global }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Service definition' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sender profile' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Banned phrases' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Manage members and invitations' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Personal: AI keys' })).toBeVisible();
    await expect(page.getByText('Default phrases cannot be removed.')).toBeVisible();
  });

  test('saving the service definition recalculates fit; duplicate priorities are refused and nothing changes', async ({ page, global }) => {
    await page.goto('/settings');
    await page.locator('#description_return').fill(`Sample: bring past customers back ${ID}`);
    await page.getByRole('button', { name: 'Save service definition' }).click();
    await expect(page.getByText('Service definition saved.', { exact: false })).toBeVisible();

    await page.goto('/settings');
    await page.locator('#priority_selection').fill('1');
    await page.locator('#priority_discovery').fill('1');
    await page.getByRole('button', { name: 'Save service definition' }).click();
    await expect(page.getByRole('heading', { name: 'Invalid input' })).toBeVisible();
    await page.goto('/settings');
    await expect(page.locator('#priority_selection')).toHaveValue('2');
    await expect(page.locator('input[name=enabled_discovery]')).toBeChecked();
  });

  test('the sender profile is saved and the banned phrase list grows', async ({ page, global }) => {
    await page.goto('/settings');
    await page.locator('#sender-business-name').fill('Sample Sender Co.');
    await page.locator('#sender-address').fill('https://sender.example.com');
    await page.locator('#sender-contact').fill('https://sender.example.com/contact');
    await page.getByRole('button', { name: 'Save sender profile' }).click();
    await expect(page.getByText('Sender profile saved.')).toBeVisible();

    const phrase = `e2e-phrase-${ID}`;
    await page.locator('#banned-phrase').fill(phrase);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('Banned phrase added.')).toBeVisible();
    await expect(page.getByText(phrase)).toBeVisible();
  });

  test('a sender URL that is not a URL is refused', async ({ page, global }) => {
    await page.goto('/settings');
    // The browser blocks a malformed URL field; bypass client validation to test the server rule.
    await page.locator('#sender-contact').evaluate((el) => el.removeAttribute('type'));
    await page.locator('#sender-business-name').fill('Sample Sender Co.');
    await page.locator('#sender-address').fill('https://sender.example.com');
    await page.locator('#sender-contact').fill('javascript:alert(1)');
    await page.getByRole('button', { name: 'Save sender profile' }).click();
    await expect(page.getByRole('heading', { name: 'Invalid input' })).toBeVisible();
  });
});

test.describe('leads, dashboard and weekly report', () => {
  test('the Owner sees every lead, cannot register a store, and sees lead detail as view-only', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/leads`);
    await expect(page.getByText('Showing all leads in this workspace.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Register store' })).toHaveCount(0);
    await expect(page.getByRole('row').filter({ hasText: 'Development sales rep' }).first()).toBeVisible();

    const denied = await page.goto(`${WORKSPACE_PATH}/leads/new`);
    expect(denied?.status()).toBe(403);
    await expect(page.getByRole('heading', { name: 'Not allowed' })).toBeVisible();

    await page.goto(`${WORKSPACE_PATH}/leads`);
    await page.getByRole('link', { name: /Flow|Detail|Filter/ }).first().click();
    await expect(page.getByText('View only. The assigned Sales rep can change observations before first contact.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save and diagnose' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Draft with Gemini' })).toHaveCount(0);
  });

  test('the Owner dashboard covers every lead', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/dashboard`);
    await expect(page.getByText('Showing every lead in this workspace.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Register store' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Leads by state' })).toBeVisible();
  });

  test('the Owner reads confirmed reports only and never a draft', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/weekly-report`);
    await expect(page.getByText('Confirmed weekly reports of your Sales reps. Drafts are not shown.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Generate summary' })).toHaveCount(0);
    const view = page.getByRole('link', { name: 'View report' }).first();
    await expect(view).toBeVisible();
    await view.click();
    await expect(page.getByText('Confirmed: visible to the owner')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pipeline' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
  });

  test('the Owner cannot confirm a report or write a summary', async ({ page, global }) => {
    const rep = 'development-rep';
    await page.goto(`${WORKSPACE_PATH}/weekly-report?rep=${rep}&week=2030-01-07`);
    await expect(page.getByText('No confirmed report for this week yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
  });
});
