// User test for issue #134 (code-review findings: HSTS scope and the manual's operator wording).
//   npx playwright test test/pr-issue-134 --project=pr
// Playwright starts the static site on http://localhost:18790 (playwright.config.ts). To use another server, set
// SITE_URL (for example http://localhost:8790/shop-prospect-diagnosis with `npm run dev:site`).
import { expect, test } from '@playwright/test';

const SITE_URL = process.env['SITE_URL'] ?? 'http://localhost:18790/shop-prospect-diagnosis';
const PAGE_PATHS = ['/', '/ai/', '/manual/', '/manual/faq/'];

test('the manual overview names the publisher and leaves each instance to its operator', async ({ page }) => {
  await page.goto(`${SITE_URL}/manual/`);
  const main = page.getByRole('main');
  await expect(
    main.getByText(
      'Prospect Diagnosis is an open source application published by Ricta Works under the MIT License. The operator of each instance manages that instance and holds its data.',
    ),
  ).toBeVisible();
  await expect(main).not.toContainText('operated by rictaworks');
});

test('the FAQ sends instance problems to the operator and software questions to the publisher', async ({ page }) => {
  await page.goto(`${SITE_URL}/manual/faq/`);
  const heading = page.getByRole('heading', { name: 'Who do I contact for trouble?' });
  const section = page.getByRole('main').locator('section').filter({ has: heading });
  await expect(section.locator('p')).toHaveText(
    'For problems with a running instance, including error pages, contact the operator of that instance and provide the Request ID. For questions about the software itself, contact info@rictaworks.jp.',
  );
  await expect(section.getByRole('link', { name: 'info@rictaworks.jp' })).toHaveAttribute(
    'href',
    'mailto:info@rictaworks.jp',
  );
});

test('the static site pages send HSTS without includeSubDomains', async ({ page }) => {
  for (const path of PAGE_PATHS) {
    const response = await page.goto(`${SITE_URL}${path}`);
    expect(response?.status()).toBe(200);
    expect(response?.headers()['strict-transport-security']).toBe('max-age=31536000');
  }
});
