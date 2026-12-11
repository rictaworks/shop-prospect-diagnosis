import type { Page } from '@playwright/test';
import {
  composeDraft,
  createEligibleLead,
  expect,
  fillObservations,
  registerStore,
  runId,
  saveObservations,
  sendCleanMessage,
  stateBadge,
  test,
  todayJst,
  WORKSPACE,
  WORKSPACE_PATH,
  writeSendableDraft,
} from './support';

// Screens and flows changed by issues 53-104 (issue 107), as the Rep: store details per lead, the selection axis from
// C2 alone, phone/visit contact, measurement totals, AI terms pages, the sidebar switcher, lead counts, claims in F5,
// Ready and back to Candidate, Engaged -> Lost (no progress), and re-engagement refused outside Dormant.
const ID = runId();
const DATE = /\d{4}-\d{2}-\d{2}/;

/** Reads one count of a weekly report table ("Pipeline", "Sent by channel", ...) for the current week. */
async function weeklyCount(page: Page, table: string, row: string): Promise<number> {
  const section = page.locator('section.weekly-card').filter({ has: page.getByRole('heading', { name: table, exact: true }) });
  const cells = section.getByRole('row').filter({ has: page.getByRole('rowheader', { name: row, exact: true }) }).getByRole('cell');
  return Number(await cells.first().innerText());
}

async function weeklyCounts(page: Page, wanted: readonly (readonly [string, string])[]): Promise<number[]> {
  await page.goto(`${WORKSPACE_PATH}/weekly-report`);
  const counts: number[] = [];
  for (const [table, row] of wanted) counts.push(await weeklyCount(page, table, row));
  return counts;
}

test.describe('lead detail (issues 53, 66)', () => {
  test('the store details of this workspace, the registered and lock dates and every eligibility rule are shown', async ({ page, global }) => {
    const name = `Info ${ID}`;
    await registerStore(page, { host: `info${ID}.example.jp`, name, industry: 'restaurant', municipality: 'Shibuya' });
    await expect(page.getByText(`Restaurant · Shibuya · info${ID}.example.jp`)).toBeVisible();
    await expect(page.getByText(new RegExp(`Registered ${todayJst()} · Duplicate lock until ${DATE.source}`))).toBeVisible();

    await fillObservations(page, `https://info${ID}.example.jp/`, { E1: 'no', E2: 'no', E3: 'unconfirmed' });
    await saveObservations(page);
    await expect(page.getByText('Eligibility checks')).toBeVisible();
    const check = (rule: string) => page.locator('main li').filter({ hasText: rule });
    for (const rule of [
      'Store URL on workspace stop list',
      'Previously declined',
      'Store closed, on long-term leave, or no-solicitation notice (E2, E1)',
      'Active duplicate lock held by another rep',
    ]) {
      await expect(check(rule)).toHaveClass('check-pass');
      await expect(check(rule)).toContainText('Pass');
    }
    await expect(check('Chain or franchise (E3)')).toHaveClass('check-unconfirmed');
    await expect(check('Chain or franchise (E3)')).toContainText('Unconfirmed');
    await expect(stateBadge(page)).toHaveText('On hold');

    // The list shows the same industry and city for this workspace.
    await page.goto(`${WORKSPACE_PATH}/leads?q=${encodeURIComponent(name)}`);
    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toContainText('Restaurant');
    await expect(row).toContainText('Shibuya');
  });
});

test.describe('diagnosis (issue 54)', () => {
  test('with C3 unconfirmed, C2 alone decides the Choice axis', async ({ page, global }) => {
    const host = `ctwo${ID}.example.jp`;
    await registerStore(page, { host, name: `Ctwo ${ID}` });
    await fillObservations(page, `https://${host}/`, { E1: 'no', E2: 'no', E3: 'no', M1: 'store_site', C2: '1' });
    await saveObservations(page);
    await expect(page.getByText('Observations saved and judged.')).toBeVisible();
    const diagnosis = page.locator('main').getByRole('heading', { name: 'Diagnosis', exact: true }).locator('xpath=ancestor::section[1]');
    await expect(diagnosis).toContainText(/Choice\s*Medium/);
    await expect(diagnosis).toContainText(/C2\s*1\s*Open page/);
    await expect(diagnosis).toContainText(/Primary issue\s*Choice/);
  });
});

test.describe('phone or visit (issue 55)', () => {
  test('talk points are shown and recording the contact makes the lead Contacted and counts a phone/visit send', async ({ page, global }) => {
    const [before] = await weeklyCounts(page, [['Sent by channel', 'Phone/visit']]);
    const path = await createEligibleLead(page, `Phone ${ID}`, `phone${ID}.example.jp`);
    await expect(page.getByRole('heading', { name: 'Talk points' })).toBeVisible();
    await expect(page.getByText('Use the Meeting brief and Talk points instead of drafting a written message.')).toBeVisible();
    const record = page.getByRole('heading', { name: 'Record contact' }).locator('xpath=ancestor::*[self::section or self::form][1]');
    await record.locator('input[type=date]').fill(todayJst());
    await page.getByRole('button', { name: 'Save record' }).click();
    await expect(stateBadge(page)).toHaveText('Contacted');
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Save record' })).toHaveCount(0);
    const [after] = await weeklyCounts(page, [['Sent by channel', 'Phone/visit']]);
    expect(after).toBe((before ?? 0) + 1);
  });
});

test.describe('measurement (issues 57, 70, 94)', () => {
  test('registration, eligibility, fit, exclusion, not-fit, sending and replies are each counted once in the weekly totals', async ({ page, global }) => {
    const rows = [
      ['Pipeline', 'New leads'],
      ['Pipeline', 'Eligible'],
      ['Pipeline', 'Fit'],
      ['Pipeline', 'Sent'],
      ['Pipeline', 'Replies'],
      ['Pipeline', 'Declines'],
      ['Excluded and not a fit', 'No-sales notice'],
      ['Excluded and not a fit', 'Not a fit: issue too small'],
      ['Sent by channel', 'Email'],
      ['Replies by intent', 'Decline'],
    ] as const;
    const before = await weeklyCounts(page, rows);

    // Eligible, a fit, sent by email, declined.
    const path = await createEligibleLead(page, `Count ${ID}`, `count${ID}.example.jp`);
    await sendCleanMessage(page);
    await page.goto(path);
    await page.getByRole('radio', { name: /Declining/ }).first().check();
    await page.getByRole('button', { name: 'Confirm choice' }).first().click();
    await expect(stateBadge(page)).toHaveText('Declined');
    // Excluded by the no-sales notice.
    await registerStore(page, { host: `countx${ID}.example.jp`, name: `Countx ${ID}` });
    await fillObservations(page, `https://countx${ID}.example.jp/`, { E1: 'yes', E2: 'no', E3: 'no' });
    await saveObservations(page);
    await expect(stateBadge(page)).toHaveText('Excluded');
    // Eligible but the issue is too small.
    await registerStore(page, { host: `counts${ID}.example.jp`, name: `Counts ${ID}` });
    await fillObservations(page, `https://counts${ID}.example.jp/`, { E1: 'no', E2: 'no', E3: 'no', M2: 'yes', D1: 'yes', D2: '20', D3: 'yes' });
    await saveObservations(page);
    await expect(stateBadge(page)).toHaveText('Not a fit');

    const after = await weeklyCounts(page, rows);
    const delta = Object.fromEntries(rows.map(([, row], i) => [row, (after[i] ?? 0) - (before[i] ?? 0)]));
    expect(delta).toEqual({
      'New leads': 3,
      Eligible: 2,
      Fit: 1,
      Sent: 1,
      Replies: 1,
      Declines: 1,
      'No-sales notice': 1,
      'Not a fit: issue too small': 1,
      Email: 1,
      Decline: 1,
    });
  });
});

test.describe('AI provider terms (issue 59)', () => {
  test('the Gemini and Jev pages explain the data use and link to the official terms; any other provider is 404', async ({ page, global }) => {
    for (const [provider, heading] of [
      ['gemini', 'Gemini'],
      ['jev', 'Jev'],
    ] as const) {
      const response = await page.goto(`/settings/ai-terms/${provider}`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'How AI providers use your data' })).toBeVisible();
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: /official terms/ })).toHaveAttribute('target', '_blank');
      await expect(page.getByRole('link', { name: 'Back to Settings' })).toBeVisible();
    }
    const other = await page.goto('/settings/ai-terms/other-provider');
    expect(other?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});

test.describe('sidebar (issue 60)', () => {
  test('the sidebar shows the user and role and switches workspaces; a workspace of others is 404', async ({ page, global }) => {
    const other = `Switch space ${ID}`;
    await page.goto('/workspaces');
    await page.getByLabel('Workspace name').fill(other);
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByRole('heading', { level: 1, name: other })).toBeVisible();

    await page.goto(`${WORKSPACE_PATH}/dashboard`);
    const sidebar = page.locator('nav, aside').filter({ has: page.getByLabel('Workspace', { exact: true }) }).first();
    await expect(sidebar).toContainText('Development sales rep');
    await expect(sidebar).toContainText('Sales rep');
    await page.getByLabel('Workspace', { exact: true }).selectOption({ label: other });
    await page.getByRole('button', { name: 'Switch' }).click();
    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}\/dashboard$/);
    await expect(sidebar).toContainText('Owner');
    await page.getByLabel('Workspace', { exact: true }).selectOption({ label: 'Development workspace' });
    await page.getByRole('button', { name: 'Switch' }).click();
    await expect(page).toHaveURL(new RegExp(`/workspaces/${WORKSPACE}/dashboard$`));

    const denied = await page.goto('/workspaces/switch?ws=not-my-workspace');
    expect(denied?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});

test.describe('leads list counts (issue 63)', () => {
  test('the list shows the total in scope and the number of matching leads', async ({ page, global }) => {
    const name = `Counted ${ID}`;
    await createEligibleLead(page, name, `counted${ID}.example.jp`);
    await page.goto(`${WORKSPACE_PATH}/leads`);
    await expect(page.getByText(/^\d+ leads assigned to you$/)).toBeVisible();
    await page.locator('#f-q').fill(name);
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('1 matching leads')).toBeVisible();
    // Fewer than the list limit: no truncation notice.
    await expect(page.getByText('Narrow the filters to see the rest.', { exact: false })).toHaveCount(0);
  });
});

test.describe('claims in F5 (issues 65, 68, 69)', () => {
  test('a claim missing from the text and a figure that differs from the observation are refused', async ({ page, global }) => {
    await createEligibleLead(page, `Claim ${ID}`, `claim${ID}.example.jp`);
    // The claim row names a sentence that is not in the text.
    await composeDraft(page, { sentence: 'Googleマップの写真が少ない点が気になりました。' });
    await expect(page.getByText('Not ready to send')).toBeVisible();
    await expect(page.getByText('This sentence is not in the text. Enter it in the text exactly as written, or remove the claim.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark as sent' })).toBeDisabled();

    // The figure does not match D2 = 6.
    const wrong = 'Googleマップの写真は7枚でした。';
    await composeDraft(page, { sentence: wrong, claim: { sentence: wrong, itemId: 'D2', figure: '7' } });
    await expect(page.getByText('Not ready to send')).toBeVisible();
    await expect(page.locator('[data-rule="figures"]')).toHaveClass(/check-fail/);
    await expect(stateBadge(page)).toHaveText('Candidate');

    // No claim at all fails the claim count.
    await composeDraft(page, { claim: { sentence: '', itemId: '', figure: '' } });
    await expect(page.locator('[data-rule="claim_count"]')).toHaveClass(/check-fail/);
  });
});

test.describe('Ready (issues 99, 101)', () => {
  test('a passing draft makes the lead Ready; an edit that fails F5 takes it back to Candidate', async ({ page, global }) => {
    await createEligibleLead(page, `Ready ${ID}`, `ready${ID}.example.jp`);
    await writeSendableDraft(page);
    await expect(stateBadge(page)).toHaveText('Ready');
    await composeDraft(page, { sentence: 'Googleマップの写真は6枚でした。ご連絡は 090-1234-5678 まで。' });
    await expect(page.getByText('Not ready to send')).toBeVisible();
    await expect(page.locator('[data-rule="personal_info"]')).toHaveClass(/check-fail/);
    await expect(stateBadge(page)).toHaveText('Candidate');
    await writeSendableDraft(page);
    await expect(stateBadge(page)).toHaveText('Ready');
  });
});

test.describe('Engaged with no progress (issue 67)', () => {
  test('the brief splits the other axes, and Engaged closes as Lost only with a reason from the list', async ({ page, request, global }) => {
    const path = await createEligibleLead(page, `Stall ${ID}`, `stall${ID}.example.jp`);
    await sendCleanMessage(page);
    await page.goto(path);
    await page.getByRole('radio', { name: /Interested/ }).first().check();
    await page.getByRole('button', { name: 'Confirm choice' }).first().click();
    await expect(stateBadge(page)).toHaveText('Engaged');
    await expect(page.getByText('Other axes covered')).toBeVisible();
    await expect(page.getByText('Other axes not covered')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Close as lost (no progress)' })).toBeVisible();

    // No reason: refused, the lead stays Engaged.
    const origin = new URL(page.url()).origin;
    const refused = await request.post(`${path}/meeting/no-progress`, { form: { reason: '' }, headers: { origin }, maxRedirects: 0 });
    expect(refused.status()).toBe(400);
    await page.goto(path);
    await expect(stateBadge(page)).toHaveText('Engaged');

    await page.getByLabel('Reason', { exact: true }).selectOption('timing');
    await page.getByRole('button', { name: 'Mark as Lost' }).click();
    await expect(stateBadge(page)).toHaveText('Lost');
    await expect(page.getByText('Closed as lost (no progress)').first()).toBeVisible();
  });
});

test.describe('re-engagement (6.2)', () => {
  test('starting re-engagement is refused for a lead that is not Dormant', async ({ page, request, global }) => {
    const path = await createEligibleLead(page, `Reeng ${ID}`, `reeng${ID}.example.jp`);
    const origin = new URL(page.url()).origin;
    const refused = await request.post(`${path}/reengage`, { headers: { origin }, maxRedirects: 0 });
    expect(refused.status()).toBe(409);
    await page.goto(path);
    await expect(stateBadge(page)).toHaveText('Candidate');
    await expect(page.getByRole('button', { name: 'Start re-engagement' })).toHaveCount(0);
  });
});
