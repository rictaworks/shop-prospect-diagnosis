// User test for issue #113 (user manual). Start the site first: npm run dev:site (http://localhost:8790).
//   npx playwright test test/pr-issue-113 --project=pr
// Set SITE_URL for the site (default http://localhost:8790).
import { expect, test } from '@playwright/test';

const SITE_URL = process.env['SITE_URL'] ?? 'http://localhost:8790';
const SUB_PAGES = [
  { name: 'Getting started', path: '/manual/getting-started/' },
  { name: 'Sales rep guide', path: '/manual/sales-rep/' },
  { name: 'Owner guide', path: '/manual/owner/' },
  { name: 'AI keys', path: '/manual/ai-keys/' },
  { name: 'Stop requests', path: '/manual/stop-requests/' },
  { name: 'FAQ', path: '/manual/faq/' },
];

test('the Manual link opens the overview and the sub-navigation opens every page', async ({ page }) => {
  await page.goto(`${SITE_URL}/`);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Manual' }).click();
  await expect(page).toHaveURL(`${SITE_URL}/manual/`);
  for (const entry of SUB_PAGES) {
    await page.goto(`${SITE_URL}/manual/`);
    await page.getByRole('navigation', { name: 'Manual navigation' }).getByRole('link', { name: entry.name, exact: true }).click();
    await expect(page).toHaveURL(`${SITE_URL}${entry.path}`);
    await expect(page.locator('h1')).toBeVisible();
  }
});

test('the AI keys page links the pricing page and the FAQ names the contact address', async ({ page }) => {
  await page.goto(`${SITE_URL}/manual/ai-keys/`);
  await expect(page.getByRole('main').getByRole('link', { name: 'https://ai.google.dev/pricing' })).toHaveAttribute('href', 'https://ai.google.dev/pricing');
  await page.goto(`${SITE_URL}/manual/faq/`);
  await expect(page.getByRole('main').getByRole('link', { name: 'info@rictaworks.jp' })).toHaveAttribute('href', 'mailto:info@rictaworks.jp');
});
