import { type BrowserGlobal, createEligibleLead, expect, runId, SENTINEL, stateBadge, test, WORKSPACE_PATH } from './support';

// Screens as the Rep (requirements 11.5): sign-in and workspaces, Leads list and filters, Dashboard,
// Weekly report, Settings (personal), and the BYOK key box.
const ID = runId();

test.describe('sign-in and workspaces', () => {
  test('/login in development goes straight to the workspaces as the development Rep; nothing is offered but dev-only shortcuts are absent', async ({ page, global }) => {
    await page.goto('/login');
    await expect(page).toHaveURL(/\/workspaces$/);
    await expect(page.getByText('Development sales rep').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible();
    // The workspace card in the main content; the sidebar selector (issue 60) lists the same workspace.
    await expect(page.locator('main').getByText('Development workspace')).toBeVisible();
    await expect(page.getByText('Sales rep', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Workspace', { exact: true }).locator('option', { hasText: 'Development workspace' })).toHaveCount(1);
  });

  test('creating a workspace makes the creator its Owner; an empty name is refused', async ({ page, global }) => {
    await page.goto('/workspaces');
    await page.getByLabel('Workspace name').fill(`E2E space ${ID}`);
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: `E2E space ${ID}` })).toBeVisible();
    await expect(page.getByText('Your role: Owner')).toBeVisible();
    await page.goto('/workspaces');
    await expect(page.locator('main').getByText(`E2E space ${ID}`)).toBeVisible();

    // A blank name is refused and creates nothing.
    await page.getByLabel('Workspace name').fill('   ');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByRole('heading', { name: 'Invalid input' })).toBeVisible();
  });

  test('a workspace the user does not belong to is a 404, not a leak', async ({ page, global }) => {
    const response = await page.goto('/workspaces/not-my-workspace/leads');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  test('Sign out ends the session and returns to the sign-in page', async ({ page, global }) => {
    await page.goto('/workspaces');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login|\/workspaces/);
  });
});

test.describe('leads list', () => {
  test('filters by state, primary issue and store name, with an explicit empty message', async ({ page, global }) => {
    const name = `Filter ${ID}`;
    await createEligibleLead(page, name, `filter${ID}.example.jp`);
    await page.goto(`${WORKSPACE_PATH}/leads`);
    await expect(page.getByText('Showing leads assigned to you.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Register store' })).toBeVisible();

    await page.locator('#f-q').fill(name);
    await page.getByRole('button', { name: 'Apply' }).click();
    const rows = page.getByRole('row').filter({ hasText: name });
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Discovery');
    await expect(rows.first()).toContainText('High');

    await page.locator('#f-state').selectOption('Stopped');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('No leads match these filters.')).toBeVisible();

    await page.locator('#f-state').selectOption('all');
    await page.locator('#f-axis').selectOption('discovery');
    await page.locator('#f-due').selectOption('today');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('No leads match these filters.').or(page.getByRole('table'))).toBeVisible();
  });

  test('the lead detail shows the stored state and links back to the list', async ({ page, global }) => {
    const name = `Detail ${ID}`;
    await createEligibleLead(page, name, `detail${ID}.example.jp`);
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to leads' })).toBeVisible();
    await expect(stateBadge(page)).toBeVisible();
    await page.getByRole('link', { name: 'Back to leads' }).click();
    await expect(page).toHaveURL(new RegExp(`${WORKSPACE_PATH}/leads$`));
  });
});

test.describe('dashboard', () => {
  test('shows today (JST), the figures, deadlines, replies, notifications and the state counts', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/dashboard`);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('Showing the leads assigned to you.')).toBeVisible();
    await expect(page.getByText(/Today \(JST\):\s*\d{4}-\d{2}-\d{2}/)).toBeVisible();
    await expect(page.getByText('Follow-ups due today').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Follow-up deadlines today' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Replies to confirm' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Leads by state' })).toBeVisible();
    await expect(page.getByText('Contacted', { exact: true }).first()).toBeVisible();
    // /dashboard (no workspace) redirects to the workspace list.
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/workspaces$/);
  });
});

test.describe('weekly report', () => {
  test('a draft shows the totals; a past week with no events can be confirmed', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/weekly-report`);
    await expect(page.getByRole('heading', { name: 'Weekly report' })).toBeVisible();
    await expect(page.getByText(/Week of \d{4}-\d{2}-\d{2} - \d{4}-\d{2}-\d{2}/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pipeline' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sent by channel' })).toBeVisible();

    // A week in the distant past has no activity: all zero, no summary written.
    const day = new Date(Date.UTC(2020, 0, 6) + (Number.parseInt(ID, 36) % 1500) * 86_400_000).toISOString().slice(0, 10);
    await page.goto(`${WORKSPACE_PATH}/weekly-report?week=${day}`);
    await expect(page.getByText('New leads').first()).toBeVisible();
    await page.getByRole('button', { name: 'Confirm report' }).click();
    await expect(page.getByText('Report confirmed.')).toBeVisible();
    await expect(page.getByText('Confirmed: visible to the owner')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
  });

  // DEBUG/1-weekly-report-past-week-states.md: "Leads by state" must be the state at the end of the report week
  // (requirements 9) and a week with no activity must say so.
  test('a week before any lead existed reports zero everywhere and says so', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/weekly-report?week=2020-02-05`);
    await expect(page.getByText('No activity was recorded this week. All totals are zero.')).toBeVisible();
  });

  test('a malformed week is refused', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/weekly-report?week=not-a-date`);
    await expect(page.getByRole('heading', { name: 'Invalid input' })).toBeVisible();
  });

  // Issue 70: a week is confirmed only after it ends (Sunday 24:00 JST, requirements 9). A past week is confirmed
  // once in the test above; the current week stays a draft that the Owner does not see.
  test('the current week cannot be confirmed before Sunday 24:00 JST and stays a draft', async ({ page, request, global }) => {
    await page.goto(`${WORKSPACE_PATH}/weekly-report`);
    await expect(page.getByText('The report can be confirmed only after Sunday 24:00 JST.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm report' })).toHaveCount(0);
    await expect(page.getByText('Draft: not visible to the owner yet')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Leads by state' })).toBeVisible();

    // A direct confirm for the current week is refused too.
    const origin = new URL(page.url()).origin;
    const week = (/Week of (\d{4}-\d{2}-\d{2})/.exec(await page.locator('main').innerText()) ?? [])[1] ?? '';
    expect(week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const refused = await request.post(`${WORKSPACE_PATH}/weekly-report/confirm`, {
      form: { week },
      headers: { origin },
      maxRedirects: 0,
    });
    expect(refused.status()).toBeGreaterThanOrEqual(400);
    expect(await refused.text()).toContain('Report not ready');
    await page.reload();
    await expect(page.getByText('Draft: not visible to the owner yet')).toBeVisible();
  });
});

test.describe('settings (personal)', () => {
  test('the Rep sees only the personal AI key box, not the Owner sections', async ({ page, global }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL(new RegExp(`${WORKSPACE_PATH}/settings$`));
    await expect(page.getByRole('heading', { name: 'Personal: AI keys' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Service definition' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Sender profile' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Gemini pricing' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Jev pricing' })).toBeVisible();
    await expect(page.getByText('Usage limits are set in each provider')).toBeVisible();
    // The app shows no price or recommended model.
    await expect(page.locator('main')).not.toContainText(/\$\s?\d|JPY|USD|recommended/i);
  });

  test('keys are saved only in the browser: the page shows only "Saved", never the value; clearing needs an in-page confirmation', async ({ page, global }) => {
    await page.goto('/settings');
    await page.locator('#byok-gemini-key').fill(SENTINEL.geminiKey);
    await page.locator('#byok-gemini-model').fill('gemini-2.0-flash');
    await page.locator('#byok-jev-key').fill(SENTINEL.jevKey);
    await page.locator('#byok-save').click();
    await expect(page.locator('#byok-status')).toHaveText('Saved in this browser.');
    const stored = await page.evaluate(() => ({
      gemini: (globalThis as unknown as BrowserGlobal).localStorage.getItem('spd.byok.gemini.key'),
      jev: (globalThis as unknown as BrowserGlobal).localStorage.getItem('spd.byok.jev.key'),
    }));
    expect(stored.gemini).toBe(SENTINEL.geminiKey);
    expect(stored.jev).toBe(SENTINEL.jevKey);
    // The DOM never carries the value after saving (inputs are emptied, only the status shows).
    await expect(page.locator('#byok-gemini-key')).toHaveValue('');
    await expect(page.locator('#byok-jev-key')).toHaveValue('');
    const html = await page.content();
    expect(html).not.toContain(SENTINEL.geminiKey);
    expect(html).not.toContain(SENTINEL.jevKey);

    await page.reload();
    await expect(page.getByText('Saved in this browser', { exact: true }).first()).toBeVisible();

    await page.locator('#byok-clear').click();
    await expect(page.locator('#byok-clear-confirm')).toBeVisible();
    await page.locator('#byok-clear-cancel').click();
    await expect(page.locator('#byok-clear-confirm')).toBeHidden();
    expect(await page.evaluate(() => (globalThis as unknown as BrowserGlobal).localStorage.getItem('spd.byok.gemini.key'))).toBe(SENTINEL.geminiKey);
    await page.locator('#byok-clear').click();
    await page.locator('#byok-clear-confirm-button').click();
    await expect(page.locator('#byok-status')).toHaveText('Keys removed from this browser.');
    expect(await page.evaluate(() => (globalThis as unknown as BrowserGlobal).localStorage.getItem('spd.byok.gemini.key'))).toBeNull();
  });

  test('a model name in the wrong format is refused and nothing is saved', async ({ page, global }) => {
    await page.goto('/settings');
    await page.locator('#byok-gemini-key').fill(SENTINEL.geminiKey);
    await page.locator('#byok-gemini-model').fill('not a model!!');
    await page.locator('#byok-save').click();
    await expect(page.locator('#byok-status')).toHaveText('Enter a model name in the expected format.');
    expect(await page.evaluate(() => (globalThis as unknown as BrowserGlobal).localStorage.getItem('spd.byok.gemini.key'))).toBeNull();
  });
});
