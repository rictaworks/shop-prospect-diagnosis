// User test for issue #133 (order of the History panel). Runs as the development Rep with seeded data:
//   .dev.vars: APP_ENV=development and DEV_AUTH_AS=rep
//   npx wrangler d1 migrations apply shop-prospect-diagnosis --local && npm run dev:seed
//   npx wrangler dev (port 8787)
//   E2E_PR_BASE_URL=http://localhost:8787 npx playwright test test/pr-issue-133 --project=pr
import { expect, test } from '@playwright/test';
import { fillObservations, registerStore, runId, saveObservations, stateBadge, todayJst } from '../e2e/support';

test('registration, phone contact and reply of one day are listed newest first, in the order they were done', async ({ page }) => {
  const id = runId();
  await registerStore(page, { host: `history${id}.example.jp`, name: `History ${id}` });
  // The smallest set of observations that makes the lead eligible and a fit (the same as in the PR's manual steps).
  await fillObservations(page, `https://history${id}.example.jp/`, { E1: 'no', E2: 'no', E3: 'no', D1: 'no', D3: 'yes' });
  await saveObservations(page);

  await page.locator('#contact-date').fill(todayJst());
  await page.getByRole('button', { name: 'Save record' }).click();
  await expect(stateBadge(page)).toHaveText('Contacted');

  await page.getByRole('radio', { name: /Asked a question/ }).check();
  await page.getByRole('button', { name: 'Confirm choice' }).click();
  await expect(stateBadge(page)).toHaveText('Engaged');

  const rows = page.locator('.history-list li');
  await expect(rows).toHaveCount(5);
  // The reply and its hand classification are saved by one button press, so their order to each other is not judged.
  const newest = (await rows.allTextContents()).slice(0, 2).join('\n');
  expect(newest).toContain('Reply classified by hand: Question');
  expect(newest).toContain('Reply recorded');
  await expect(rows.nth(2)).toContainText('First message sent');
  await expect(rows.nth(3)).toContainText('Diagnosed');
  await expect(rows.nth(4)).toContainText('Registered');
});
