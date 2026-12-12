// User test for issue #119 (top page rebuilt to match the landing page mock). Start the servers first:
//   1. npm run dev:site   (static site, http://localhost:8790; its sign-in buttons point at the app)
//   2. npx wrangler dev -c wrangler.toml --var APP_ENV:development   (app, http://localhost:8787)
//   3. npx playwright test test/pr-issue-119 --project=pr
// Set SITE_URL for the site (default http://localhost:8790).
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { TOP_PAGE_H1 } from '../e2e/support';

const SITE_URL = process.env['SITE_URL'] ?? 'http://localhost:8790';
const SCREENSHOT_DIR = fileURLToPath(new URL('screenshots', import.meta.url));

test('desktop: the top page shows the headline, the sign-in buttons, the manual link and the AI keys section', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = await page.goto(`${SITE_URL}/`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Sign in with Google' })).toHaveCount(2);
  await expect(page.getByRole('main').locator('a[href="/manual/"]').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Your AI keys' })).toBeVisible();
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: resolve(SCREENSHOT_DIR, 'desktop-1440.png'), fullPage: true });
});

test('mobile: the top page fits the width without sideways scrolling and the hero image shows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${SITE_URL}/`);
  await expect(page.locator('img.lp-hero-image')).toHaveJSProperty('naturalWidth', 1200);
  const overflow = await page.evaluate(() => {
    const g = globalThis as unknown as { document: { documentElement: { scrollWidth: number } }; innerWidth: number };
    return g.document.documentElement.scrollWidth - g.innerWidth;
  });
  expect(overflow).toBeLessThanOrEqual(0);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: resolve(SCREENSHOT_DIR, 'mobile-390.png'), fullPage: true });
});

test('the sign-in button opens the app', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${SITE_URL}/`);
  await page.getByRole('main').getByRole('link', { name: 'Sign in with Google' }).first().click();
  await expect(page).toHaveURL(/\/login$|\/workspaces/);
});
