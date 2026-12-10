import {
  createEligibleLead,
  dayFromNowJst,
  expect,
  fillObservations,
  registerStore,
  runId,
  saveObservations,
  SENTINEL,
  stateBadge,
  test,
  WORKSPACE_PATH,
  type BrowserGlobal,
} from './support';

// Error paths as the Rep (requirements 4.2, 4.3, 4.5, 5, 6.3, 7, 11.3): excluded, head office route, not a fit,
// expired diagnosis, duplicate registration, stop ledger, F5 fail, missing key, bad input.
const ID = runId();

async function observeExcluded(page: import('@playwright/test').Page, name: string, host: string, plan: Record<string, string>) {
  const path = await registerStore(page, { host, name });
  await fillObservations(page, `https://${host}/`, plan);
  await saveObservations(page);
  return path;
}

test.describe('registration input', () => {
  test('missing URL, a non-http scheme and an unreadable URL are refused with explicit messages', async ({ page, global }) => {
    await page.goto(`${WORKSPACE_PATH}/leads/new`);
    await page.locator('#tradeName').fill('Bad input');
    await page.locator('#municipality').fill('Setagaya');
    await page.getByRole('button', { name: 'Register store' }).click();
    await expect(page.getByText('The store URL is missing. Enter the store website URL or its Google Maps URL.')).toBeVisible();

    await page.locator('#ownSiteUrl').fill('ftp://bad.example.jp/');
    await page.locator('#tradeName').fill('Bad input');
    await page.locator('#municipality').fill('Setagaya');
    await page.getByRole('button', { name: 'Register store' }).click();
    await expect(page.getByText('Only http and https addresses can be used.')).toBeVisible();

    await page.locator('#ownSiteUrl').fill('not a url at all');
    await page.locator('#tradeName').fill('Bad input');
    await page.locator('#municipality').fill('Setagaya');
    await page.getByRole('button', { name: 'Register store' }).click();
    await expect(page.getByText('This URL could not be read. Check the address and try again.')).toBeVisible();
  });

  test('a duplicate registration of the same store (even written differently) is refused', async ({ page, global }) => {
    const host = `dup${ID}.example.jp`;
    await registerStore(page, { host, name: `Dup ${ID}` });
    await page.goto(`${WORKSPACE_PATH}/leads/new`);
    await page.locator('#ownSiteUrl').fill(`HTTPS://www.${host.toUpperCase()}/?utm=1#top`);
    await page.locator('#tradeName').fill(`Dup again ${ID}`);
    await page.locator('#municipality').fill('Setagaya');
    await page.getByRole('button', { name: 'Register store' }).click();
    await expect(page.getByText('This store already has an active lead in this workspace.')).toBeVisible();
  });
});

test.describe('observation input', () => {
  test('evidence must be a public page of the store, Maps, booking or social media; the date cannot be in the future', async ({
    page,
    global,
  }) => {
    const host = `obs${ID}.example.jp`;
    const obsPath = await registerStore(page, { host, name: `Obs ${ID}` });
    await fillObservations(page, 'https://evil.example.com/page', { E1: 'no' });
    await saveObservations(page);
    await expect(page.getByText('Some items could not be saved. Correct them and save again.')).toBeVisible();
    await expect(page.getByText('The evidence URL must be a public http or https page', { exact: false })).toBeVisible();

    await fillObservations(page, `https://${host}/`, { E1: 'no' }, dayFromNowJst(5));
    await saveObservations(page);
    await expect(page.getByText('The observed date cannot be after today.')).toBeVisible();

    // A confirmed answer without an evidence URL is refused too.
    await page.goto(obsPath);
    await page.locator('input[name=answer_E2][value=no]').check();
    await saveObservations(page);
    await expect(page.getByText('An evidence URL is required for a confirmed item.')).toBeVisible();
  });
});

test.describe('eligibility and fit', () => {
  test('E1 yes (no-sales notice) excludes the lead: no diagnosis, no channels, no draft', async ({ page, global }) => {
    const path = await observeExcluded(page, `Excl ${ID}`, `excl${ID}.example.jp`, { E1: 'yes', E2: 'no', E3: 'no' });
    await expect(stateBadge(page)).toHaveText('Excluded');
    await expect(page.getByText('The store page says it does not accept solicitation.')).toBeVisible();
    await expect(page.getByText('A diagnosis is made only for eligible stores.')).toBeVisible();
    await expect(page.getByText('Channels are shown only for eligible stores.')).toBeVisible();
    await expect(page.getByText('A message can be written only for an eligible Store.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Draft with Gemini' })).toHaveCount(0);
    await page.goto(path);
    await expect(stateBadge(page)).toHaveText('Excluded');
  });

  test('E2 yes excludes as closed; E3 yes is routed to head office', async ({ page, global }) => {
    await observeExcluded(page, `Closed ${ID}`, `closed${ID}.example.jp`, { E1: 'no', E2: 'yes', E3: 'no' });
    await expect(stateBadge(page)).toHaveText('Excluded');
    await expect(page.getByText('The Store is closed or on long-term leave.')).toBeVisible();
    await observeExcluded(page, `Chain ${ID}`, `chain${ID}.example.jp`, { E1: 'no', E2: 'no', E3: 'yes' });
    await expect(stateBadge(page)).toHaveText('HQ route');
  });

  test('a small main issue is Not a fit and no draft can be written', async ({ page, global }) => {
    await observeExcluded(page, `Small ${ID}`, `small${ID}.example.jp`, {
      E1: 'no', E2: 'no', E3: 'no', M2: 'yes', D1: 'yes', D2: '20', D3: 'yes',
    });
    await expect(stateBadge(page)).toHaveText('Not a fit');
    await expect(page.getByText('The primary issue is too small to act on.')).toBeVisible();
    await expect(page.getByText('The Primary issue does not fit your service, so no message is written.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Write by hand' })).toHaveCount(0);
  });

  test('an eligible store with nothing assessable is Not a fit (no candidate axis)', async ({ page, global }) => {
    await observeExcluded(page, `NoAxis ${ID}`, `noaxis${ID}.example.jp`, { E1: 'no', E2: 'no', E3: 'no' });
    await expect(stateBadge(page)).toHaveText('Not a fit');
    await expect(page.getByText('No axis this service solves can be assessed.')).toBeVisible();
  });

  test('a diagnosis older than 30 days is expired and no message can be written from it', async ({ page, global }) => {
    const host = `old${ID}.example.jp`;
    await registerStore(page, { host, name: `Old ${ID}` });
    await fillObservations(page, `https://${host}/`, { E1: 'no', E2: 'no', E3: 'no', M1: 'store_site', D1: 'no', D2: '6', D3: 'yes' }, dayFromNowJst(-45));
    await saveObservations(page);
    await expect(page.getByText('This diagnosis has expired. Observe the store again to diagnose it.')).toBeVisible();
    await expect(page.getByText('The Diagnosis has expired. Observe the Store again before writing a message.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Write by hand' })).toHaveCount(0);
  });
});

test.describe('stop ledger', () => {
  test('stopping needs the confirmation tick; afterwards the store cannot be registered again nor drafted', async ({ page, global }) => {
    const host = `ledger${ID}.example.jp`;
    const path = await createEligibleLead(page, `Ledger ${ID}`, host);
    await expect(stateBadge(page)).not.toHaveText('Stopped');

    // The tick is required: without it nothing happens.
    await page.getByRole('button', { name: 'Stop contact' }).first().click();
    await expect(stateBadge(page)).not.toHaveText('Stopped');
    await page.getByLabel('I confirm that this store must not be contacted again').first().check();
    await page.getByRole('button', { name: 'Stop contact' }).first().click();
    await expect(page.getByText('Contact with this store was stopped and the store is on the stop list.').first()).toBeVisible();
    await expect(stateBadge(page)).toHaveText('Stopped');
    await expect(page.getByText('Contact stopped by the Sales rep').first()).toBeVisible();

    // No draft can be written for a stopped store.
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Write by hand' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Draft with Gemini' })).toHaveCount(0);

    // Registering it again, written in another form, is refused with the stop-list message.
    await page.goto(`${WORKSPACE_PATH}/leads/new`);
    await page.locator('#ownSiteUrl').fill(`https://www.${host}/?from=e2e#top`);
    await page.locator('#tradeName').fill(`Ledger again ${ID}`);
    await page.locator('#municipality').fill('Setagaya');
    await page.getByRole('button', { name: 'Register store' }).click();
    await expect(page.getByText('This store is on the stop list of this workspace, so it cannot be registered.')).toBeVisible();
  });

  test('a store whose reply says to decline is also barred (Declined goes to the ledger)', async ({ page, global }) => {
    const host = `decl${ID}.example.jp`;
    const path = await createEligibleLead(page, `Decl ${ID}`, host);
    await page.getByRole('button', { name: 'Write by hand' }).click();
    await page.getByRole('button', { name: 'Mark as sent' }).click();
    await expect(stateBadge(page)).toHaveText('Contacted');
    await page.goto(path);
    await page.getByRole('radio', { name: /Declining/ }).first().check();
    await page.getByRole('button', { name: 'Confirm choice' }).first().click();
    await expect(stateBadge(page)).toHaveText('Declined');
    await page.goto(`${WORKSPACE_PATH}/leads/new`);
    await page.locator('#ownSiteUrl').fill(`https://${host}/`);
    await page.locator('#tradeName').fill(`Decl again ${ID}`);
    await page.locator('#municipality').fill('Setagaya');
    await page.getByRole('button', { name: 'Register store' }).click();
    await expect(page.getByText('This store is on the stop list of this workspace, so it cannot be registered.')).toBeVisible();
  });
});

test.describe('keys', () => {
  test('a saved fake Gemini key that the provider cannot accept ends in an explicit error and the key is never shown', async ({
    page,
    global,
  }) => {
    test.setTimeout(120_000);
    const path = await createEligibleLead(page, `Key ${ID}`, `key${ID}.example.jp`);
    await page.addInitScript(
      ([key, model]) => {
        (globalThis as unknown as BrowserGlobal).localStorage.setItem('spd.byok.gemini.key', key as string);
        (globalThis as unknown as BrowserGlobal).localStorage.setItem('spd.byok.gemini.model', model as string);
      },
      [SENTINEL.geminiKey, 'gemini-e2e-model'],
    );
    await page.goto(path);
    await page.getByRole('button', { name: 'Draft with Gemini' }).click();
    // Whatever the provider answers (or if it cannot be reached), the result is a named error, never a silent success.
    await expect(page.locator('#draft-status')).toContainText(/Gemini|model|request failed/i, { timeout: 90_000 });
    await expect(page.getByText('Draft created and checked.')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(SENTINEL.geminiKey);
    await expect(stateBadge(page)).not.toHaveText('Contacted');
  });

  test('the weekly summary without a Gemini key is an explicit message and the table stays', async ({ page, global }) => {
    // The week of the seeded leads (registered 2026-12-01) has activity, so a summary can be asked for; no test
    // confirms it, so the draft with its Generate button is always there. A week with no activity writes no summary.
    const day = '2026-11-30';
    await page.goto(`${WORKSPACE_PATH}/weekly-report?week=${day}`);
    await page.getByRole('button', { name: 'Generate summary' }).click();
    await expect(
      page.getByText('The summary was not written because your Gemini key or model is not set.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pipeline' })).toBeVisible();
  });

  test('an unknown lead id is a 404 page, not a blank or a stack trace', async ({ page, global }) => {
    const response = await page.goto(`${WORKSPACE_PATH}/leads/00000000-0000-0000-0000-000000000000`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });
});
