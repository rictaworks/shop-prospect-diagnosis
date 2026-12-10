import { expect, runId, test } from './support';

// Admin Worker screens (requirements 11.1, 11.6): the Stop audit and the Incident lookup. In development the
// Access check is off (APP_ENV=development); everything else is the production behaviour. The public stop
// requests made by opt-out.public.spec.ts and the rep stops from errors.rep.spec.ts are counted here.
test('the stop audit shows totals by source and the daily table, and never a store or lead', async ({ page, global }) => {
  const response = await page.goto('/stops');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Developer console' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Totals by source' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entries by day (JST)' })).toBeVisible();
  const total = async (source: string): Promise<number> =>
    Number(await page.getByRole('row').filter({ hasText: source }).first().getByRole('cell').nth(1).innerText());
  expect(await total('Stop contact page')).toBeGreaterThan(0);
  expect(await total('Reply classification')).toBeGreaterThan(0);
  await expect(page.getByText('Read-only console.')).toBeVisible();
  const html = await page.content();
  expect(html).not.toMatch(/opt-out\?token=|Stopme|Ledger|example\.jp/);
});

test('every admin response carries the hardening headers and no-store', async ({ request }) => {
  for (const path of ['/stops', '/incidents', '/nope']) {
    const response = await request.get(path);
    const headers = response.headers();
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-robots-tag']).toContain('noindex');
    expect(headers['content-security-policy']).toContain("default-src 'none'");
    expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  }
});

test('the incident lookup validates the request ID and says explicitly when the log source is not configured', async ({ request }) => {
  expect((await request.get('/incidents?requestId=../secret')).status()).toBe(400);
  const unconfigured = await request.get(`/incidents?requestId=req-${runId()}`);
  expect(unconfigured.status()).toBe(503);
  expect(await unconfigured.text()).toBe('log_source_not_configured');
});

test('only reads are allowed: a write method is refused and an unknown path is 404', async ({ request }) => {
  expect((await request.post('/stops')).status()).toBe(405);
  expect((await request.delete('/stops')).status()).toBe(405);
  expect((await request.get('/leads')).status()).toBe(404);
});

test('the console links lead to the two screens', async ({ page, global }) => {
  await page.goto('/stops');
  await page.getByRole('link', { name: 'Incident lookup' }).click();
  await expect(page).toHaveURL(/\/incidents/);
});
