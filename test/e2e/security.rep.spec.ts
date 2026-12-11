import { createEligibleLead, expect, registerStore, runId, sendCleanMessage, stateBadge, test, WORKSPACE_PATH } from './support';

// Cross-cutting behaviour as the Rep: roles, same-origin writes, escaping, and the byok client script.
const ID = runId();

test('a store name with markup is shown as text and never runs (no dialog, no element)', async ({ page, global }) => {
  const name = `<img src=x onerror=alert(1)> ${ID}`;
  await registerStore(page, { host: `xss${ID}.example.jp`, name });
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.locator('main img[src="x"]')).toHaveCount(0);
});

test('write routes refuse a request from another origin and refuse Owner-only writes for a Rep', async ({ page, request, global }) => {
  await page.goto(`${WORKSPACE_PATH}/settings`);
  const base = new URL(page.url()).origin;
  // Another origin: refused before anything is read.
  const crossOrigin = await request.post(`${WORKSPACE_PATH}/leads/new`, {
    form: { ownSiteUrl: `https://csrf${ID}.example.jp/`, tradeName: 'Csrf', industry: 'hair_salon', municipality: 'Setagaya' },
    headers: { origin: 'https://evil.example.com' },
    maxRedirects: 0,
  });
  expect(crossOrigin.status()).toBe(403);
  // Same origin but the wrong role.
  for (const path of ['settings/service', 'settings/sender', 'settings/banned-phrases', 'invitations']) {
    const denied = await request.post(`${WORKSPACE_PATH}/${path}`, {
      form: { phrase: 'x', business_name: 'x', address_or_url: 'x', contact_url: 'https://x.example.com' },
      headers: { origin: base },
      maxRedirects: 0,
    });
    expect(denied.status(), path).toBe(403);
  }
  await page.goto(`${WORKSPACE_PATH}/leads`);
  await expect(page.getByText(`csrf${ID}`)).toHaveCount(0);
});

test('the browser script that handles keys uses no native dialog', async ({ request }) => {
  const script = await (await request.get('/assets/byok-client.js')).text();
  expect(script.length).toBeGreaterThan(0);
  expect(script).not.toMatch(/\b(alert|confirm|prompt)\s*\(/);
});

test('hand classification: an automatic reply keeps the state and the follow-up schedule', async ({ page, global }) => {
  const path = await createEligibleLead(page, `Auto ${ID}`, `auto${ID}.example.jp`);
  await sendCleanMessage(page);
  await expect(page.getByText('The next follow-up can be written from its due date.').first()).toBeVisible();
  await page.goto(path);
  await page.getByRole('radio', { name: /Automatic reply/ }).first().check();
  await page.getByRole('button', { name: 'Confirm choice' }).first().click();
  await expect(stateBadge(page)).toHaveText('Contacted');
  await expect(page.getByText('Noted as an automatic reply. The follow-up schedule is unchanged.').first()).toBeVisible();
});

test('hand classification as a stop request ends in Stopped and the stop ledger', async ({ page, global }) => {
  const host = `handstop${ID}.example.jp`;
  const path = await createEligibleLead(page, `Handstop ${ID}`, host);
  await sendCleanMessage(page);
  await page.goto(path);
  await page.getByRole('radio', { name: /Asked to stop contact/ }).first().check();
  await page.getByRole('button', { name: 'Confirm choice' }).first().click();
  await expect(stateBadge(page)).toHaveText('Stopped');
  // The store is on the stop ledger: registering it again is refused.
  await page.goto(`${WORKSPACE_PATH}/leads/new`);
  await page.locator('#ownSiteUrl').fill(`https://${host}/`);
  await page.locator('#tradeName').fill(`Handstop again ${ID}`);
  await page.locator('#municipality').fill('Setagaya');
  await page.getByRole('button', { name: 'Register store' }).click();
  await expect(page.getByText('This store is on the stop list of this workspace, so it cannot be registered.')).toBeVisible();
});

// DEBUG/2-lead-detail-sections-twice.md
test('lead detail renders Reply, History and Meeting once (unique element ids)', async ({ page, global }) => {
  await createEligibleLead(page, `Once ${ID}`, `once${ID}.example.jp`);
  await expect(page.locator('#reply-heading')).toHaveCount(1);
  await expect(page.locator('#history-heading')).toHaveCount(1);
  await expect(page.locator('#meeting-heading')).toHaveCount(1);
});
