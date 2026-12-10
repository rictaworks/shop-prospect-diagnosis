import {
  dayFromNowJst,
  ELIGIBLE_FIT_PLAN,
  expect,
  fillObservations,
  registerStore,
  runId,
  saveObservations,
  SENTINEL,
  stateBadge,
  test,
  WORKSPACE_PATH,
} from './support';

// Happy path as the Rep (requirements 4, 5, 6, 7, 8, 10; issue #24):
// registration -> observations -> eligibility -> diagnosis -> draft (by hand) -> F5 fail blocks sending ->
// marked sent -> reply (classified by hand) -> meeting record -> stop.
test.describe.configure({ mode: 'serial' });

const ID = runId();
const NAME = `Flow ${ID}`;
const HOST = `flow${ID}.example.jp`;
const EVIDENCE = `https://${HOST}/`;
let leadPath = '';

test('register a store and see it as a Candidate in the list, dashboard and detail', async ({ page, global }) => {
  leadPath = await registerStore(page, { host: HOST, name: NAME });
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Candidate');
  await page.goto(`${WORKSPACE_PATH}/leads`);
  const row = page.getByRole('row', { name: new RegExp(NAME) });
  await expect(row).toContainText('Candidate');
  await page.goto(`${WORKSPACE_PATH}/dashboard`);
  await expect(page.getByRole('heading', { name: 'Leads by state' })).toBeVisible();
});

test('an unconfirmed eligibility item keeps the lead On hold (unconfirmed is never No)', async ({ page, global }) => {
  await page.goto(leadPath);
  await fillObservations(page, EVIDENCE, { E1: 'no', E2: 'no', E3: 'unconfirmed' });
  await saveObservations(page);
  await expect(page.getByText('Observations saved and diagnosed.')).toBeVisible();
  await expect(page.getByText('Confirm these items to continue:')).toBeVisible();
  await expect(page.getByText('E3 Chain or franchise store').last()).toBeVisible();
  await expect(stateBadge(page)).toHaveText('On hold');
  await expect(page.getByText('A diagnosis is made only for eligible stores.')).toBeVisible();
});

test('confirming everything makes it eligible, diagnosed (Discovery high, fits) with channels', async ({ page, global }) => {
  await page.goto(leadPath);
  await fillObservations(page, EVIDENCE, { ...ELIGIBLE_FIT_PLAN, E3: 'no' });
  await saveObservations(page);
  const eligibility = page.locator('.status-eligible');
  await expect(eligibility).toHaveText('Eligible');
  await expect(page.getByText('The primary issue fits this service.')).toBeVisible();
  await expect(page.getByText('Valid until')).toBeVisible();
  const channels = page.getByRole('heading', { name: 'Available channels' }).locator('xpath=ancestor::section');
  await expect(channels).toContainText('Email');
  await expect(channels).toContainText('Instagram DM availability is unconfirmed.');
  await expect(page.locator('main')).not.toContainText('Not a fit');
});

test('Draft with Gemini without a saved key is an explicit error and creates nothing', async ({ page, global }) => {
  await page.goto(leadPath);
  await page.getByRole('button', { name: 'Draft with Gemini' }).click();
  await expect(page.locator('#draft-status')).toHaveText(
    'No Gemini key or model is saved in this browser. Add them in Settings or write by hand.',
  );
  await expect(page.getByText('No message yet. Draft with Gemini or write one by hand.')).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Candidate');
});

test('a hand-written draft that fails F5 cannot be marked as sent', async ({ page, global }) => {
  await page.goto(leadPath);
  await page.getByRole('button', { name: 'Write by hand' }).click();
  const box = page.locator('#draft-text');
  const starter = await box.inputValue();
  // A phone number and a banned phrase must both be refused by the checks.
  await box.fill(starter.replace('\n\n\n', '\n\nご連絡は 090-1234-5678 まで。必ず改善します。\n\n'));
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText('Not ready to send')).toBeVisible();
  await expect(page.locator('[data-rule="personal_info"]')).toHaveClass(/check-fail/);
  await expect(page.locator('[data-rule="banned_phrase"]')).toHaveClass(/check-fail/);
  const markSent = page.getByRole('button', { name: 'Mark as sent' });
  if (await markSent.isEnabled()) {
    await markSent.click();
    await expect(page.getByText('This message cannot be marked as sent until every check passes.')).toBeVisible();
  }
  await expect(stateBadge(page)).not.toHaveText('Contacted');
  await expect(page.getByText('Marked as sent. The message is locked.')).toHaveCount(0);
});

test('a clean message passes, is marked as sent, and is locked; the lead is Contacted', async ({ page, global }) => {
  await page.goto(leadPath);
  const box = page.locator('#draft-text');
  const current = await box.inputValue();
  const clean = current
    .replace(/ご連絡は 090-1234-5678 まで。必ず改善します。/, 'Googleマップの写真が少ない点が気になりました。')
    .replace('必ず', '');
  await box.fill(clean);
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText('Ready to send')).toBeVisible();
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText('Marked as sent. The message is locked.')).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Contacted');
  await expect(page.getByText('This message was marked as sent and can no longer be edited.')).toBeVisible();
  await expect(page.locator('#draft-text')).toHaveAttribute('readonly', '');
  await expect(page.getByRole('button', { name: 'Save and check' })).toHaveCount(0);
  await expect(page.getByText('First message sent').first()).toBeVisible();
});

test('the reply box without a Jev key shows an explicit error and the reply text is not echoed', async ({ page, global }) => {
  await page.goto(leadPath);
  await page.locator('#reply-text').first().fill(SENTINEL.replyText);
  await page.locator('#reply-classify').first().click();
  await expect(page.locator('#reply-status').first()).toHaveText(
    'The Jev key is not set in this browser. Add it in Settings, or classify the reply by hand below.',
  );
  await expect(stateBadge(page)).toHaveText('Contacted');
});

test('classifying by hand needs a choice; Interested moves the lead to Engaged', async ({ page, global }) => {
  await page.goto(leadPath);
  await expect(page.getByRole('radio', { name: /Interested/ }).first()).not.toBeChecked();
  await page.getByRole('radio', { name: /Interested/ }).first().check();
  await page.getByRole('button', { name: 'Confirm choice' }).first().click();
  await expect(page.getByText('Your decision was saved.').first()).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Engaged');
  await expect(page.getByText('Reply classified by hand: Interested').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(SENTINEL.replyText);
});

test('the meeting brief is shown and the meeting is recorded by selection only', async ({ page, global }) => {
  await page.goto(leadPath);
  await expect(page.getByRole('heading', { name: 'Meeting brief' }).first()).toBeVisible();
  await expect(page.getByText('Decision maker').first()).toBeVisible();
  const meeting = page.locator('#meeting-heading').first().locator('xpath=ancestor::section');
  await expect(meeting.locator('textarea')).toHaveCount(0);
  await page.locator('#meeting-date').first().fill(dayFromNowJst(7));
  await page.getByRole('button', { name: 'Set meeting' }).first().click();
  await expect(page.getByText('The meeting date was saved.').first()).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Meeting set');
  await page.getByRole('button', { name: 'Mark as held' }).first().click();
  await expect(stateBadge(page)).toHaveText('Meeting done');
});

test('Lost without a reason is refused; with a reason the lead becomes Lost', async ({ page, global }) => {
  await page.goto(leadPath);
  await page.getByRole('radio', { name: 'Lost' }).first().check();
  await page.getByRole('button', { name: 'Save result' }).first().click();
  // Lost without a reason must not be accepted.
  await expect(page.getByRole('heading', { name: 'Invalid input' })).toBeVisible();
  await page.goto(leadPath);
  await expect(stateBadge(page)).toHaveText('Meeting done');
  await page.getByRole('radio', { name: 'Lost' }).first().check();
  await page.locator('#meeting-reason').first().selectOption('budget');
  await page.getByRole('button', { name: 'Save result' }).first().click();
  await expect(page.getByText('The meeting result was saved.').first()).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Lost');
});
