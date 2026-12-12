import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { TOP_PAGE_H1 } from './support';

// Top page layout (issue #119): the landing page must match app-ui/LandingPage.dc.html at desktop and mobile widths.
// The site runs on http://localhost:18790 with the sign-in link built to the owner server (http://localhost:18787).
const SITE = 'http://localhost:18790';
const OWNER_APP = 'http://localhost:18787';
const SCREENSHOT_DIR = fileURLToPath(new URL('../../test-results/issue-119', import.meta.url));
const NAVY = 'rgb(10, 22, 40)';
const ORANGE = 'rgb(244, 124, 32)';
const TOUCH_TARGET_MIN = 44;

type Box = { x: number; y: number; width: number; height: number };

function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no bounding box');
  return box;
}

const centerY = (box: Box): number => box.y + box.height / 2;

/** Width of the document and of the viewport, read in the browser (the test tsconfig has no DOM lib). */
async function widths(page: Page): Promise<{ scroll: number; viewport: number }> {
  return page.evaluate(() => {
    const g = globalThis as unknown as { document: { documentElement: { scrollWidth: number } }; innerWidth: number };
    return { scroll: g.document.documentElement.scrollWidth, viewport: g.innerWidth };
  });
}

async function openTopPage(page: Page): Promise<string[]> {
  const problems = watchConsole(page);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('h1')).toBeVisible();
  return problems;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scroll, viewport } = await widths(page);
  expect(scroll).toBeLessThanOrEqual(viewport);
  for (const section of await page.locator('section').all()) {
    const box = await boxOf(section);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport + 0.5);
  }
}

function sharedChecks(viewportName: string): void {
  test(`${viewportName}: the page renders with the sections, one h1, no console errors and no emoji`, async ({
    page,
  }) => {
    const problems = await openTopPage(page);
    await expect(page.locator('h1')).toHaveCount(1);
    for (const id of ['how-title', 'features-title', 'not-title', 'keys-title', 'cta-title']) {
      await expect(page.locator(`section[aria-labelledby="${id}"] h2`)).toHaveCount(1);
    }
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 250)');
    const text = await page.locator('body').innerText();
    expect(/\p{Extended_Pictographic}/u.test(text)).toBe(false);
    expect(problems).toEqual([]);
  });

  test(`${viewportName}: the hero image is served and decoded at 1200 x 900 (CSP allows it)`, async ({ page }) => {
    const problems = await openTopPage(page);
    const image = page.locator('img.lp-hero-image');
    await expect(image).toHaveJSProperty('complete', true);
    await expect(image).toHaveJSProperty('naturalWidth', 1200);
    await expect(image).toHaveJSProperty('naturalHeight', 900);
    expect(problems).toEqual([]);
  });

  test(`${viewportName}: the h1 is the hero title`, async ({ page }) => {
    await openTopPage(page);
    await expect(page.locator('section.lp-hero h1')).toHaveText(TOP_PAGE_H1);
  });

  test(`${viewportName}: no horizontal overflow and no section wider than the viewport`, async ({ page }) => {
    await openTopPage(page);
    await expectNoHorizontalOverflow(page);
  });

  test(`${viewportName}: both sign-in buttons point at the app and the orange buttons keep navy text`, async ({
    page,
  }) => {
    await openTopPage(page);
    const signIn = page.getByRole('main').locator(`a.button[href="${OWNER_APP}/login"]`);
    await expect(signIn).toHaveCount(2);
    for (const button of await signIn.all()) {
      await expect(button).toHaveCSS('background-color', ORANGE);
      await expect(button).toHaveCSS('color', NAVY);
    }
  });

  test(`${viewportName}: the manual and AI links in the main content navigate`, async ({ page }) => {
    await openTopPage(page);
    await page.getByRole('main').locator('a[href="/manual/"]').first().click();
    await expect(page).toHaveURL(`${SITE}/manual/`);
    await page.goto('/');
    await page.getByRole('main').locator('a[href="/ai/"]').first().click();
    await expect(page).toHaveURL(`${SITE}/ai/`);
  });

  test(`${viewportName}: the colors of the bands match the mock tokens`, async ({ page }) => {
    await openTopPage(page);
    await expect(page.locator('section.lp-hero')).toHaveCSS('background-color', NAVY);
    await expect(page.locator('section[aria-labelledby="features-title"]')).toHaveCSS(
      'background-color',
      'rgb(255, 255, 255)',
    );
    await expect(page.locator('section[aria-labelledby="not-title"]')).toHaveCSS('background-color', 'rgb(10, 22, 40)');
  });

  test(`${viewportName}: a full-page screenshot is saved for the PR`, async ({ page }) => {
    await openTopPage(page);
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const name = viewportName === 'desktop' ? 'desktop-1440.png' : 'mobile-390.png';
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, name), fullPage: true });
  });
}

test.describe('desktop 1440 x 900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  sharedChecks('desktop');

  test('the hero text and the image sit side by side', async ({ page }) => {
    await openTopPage(page);
    const text = await boxOf(page.locator('.lp-hero-text'));
    const image = await boxOf(page.locator('img.lp-hero-image'));
    expect(image.x).toBeGreaterThan(text.x + text.width - 1);
    expect(Math.abs(centerY(image) - centerY(text))).toBeLessThanOrEqual(80);
  });

  test('the four steps, three features and two not-do items each share one row', async ({ page }) => {
    await openTopPage(page);
    const steps = await Promise.all((await page.locator('.lp-grid-steps > li').all()).map(boxOf));
    expect(steps).toHaveLength(4);
    for (const step of steps) expect(Math.abs(step.y - (steps[0] as Box).y)).toBeLessThan(1);

    const features = await Promise.all((await page.locator('.lp-grid-features > li').all()).map(boxOf));
    expect(features).toHaveLength(6);
    expect(Math.abs((features[0] as Box).y - (features[2] as Box).y)).toBeLessThan(1);
    expect(Math.abs((features[3] as Box).y - (features[5] as Box).y)).toBeLessThan(1);
    expect((features[3] as Box).y).toBeGreaterThan((features[0] as Box).y);

    const notItems = await Promise.all((await page.locator('.lp-grid-not > li').all()).map(boxOf));
    expect(notItems).toHaveLength(4);
    expect(Math.abs((notItems[0] as Box).y - (notItems[1] as Box).y)).toBeLessThan(1);
    expect((notItems[2] as Box).y).toBeGreaterThan((notItems[0] as Box).y);
  });

  test('the call to action button is right of its text, and the footer nav is right of the footer info', async ({
    page,
  }) => {
    await openTopPage(page);
    const ctaText = await boxOf(page.locator('.lp-cta-text'));
    const ctaButton = await boxOf(page.locator('.lp-cta a.button'));
    expect(ctaButton.x).toBeGreaterThan(ctaText.x + ctaText.width - 1);
    const info = await boxOf(page.locator('.lp-footer-info'));
    const footerNav = await boxOf(page.locator('nav.lp-footer-nav'));
    expect(footerNav.x).toBeGreaterThan(info.x + info.width - 1);
  });
});

test.describe('mobile 390 x 844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  sharedChecks('mobile');

  test('the hero image is below the hero text', async ({ page }) => {
    await openTopPage(page);
    const text = await boxOf(page.locator('.lp-hero-text'));
    const image = await boxOf(page.locator('img.lp-hero-image'));
    expect(image.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
  });

  test('every grid is one column', async ({ page }) => {
    await openTopPage(page);
    for (const selector of ['.lp-grid-steps > li', '.lp-grid-features > li', '.lp-grid-not > li']) {
      const boxes = await Promise.all((await page.locator(selector).all()).map(boxOf));
      expect(boxes.length).toBeGreaterThan(1);
      for (const box of boxes) expect(Math.abs(box.x - (boxes[0] as Box).x)).toBeLessThan(1);
    }
  });

  test('every link in the main content has a touch target of at least 44 px', async ({ page }) => {
    await openTopPage(page);
    const links = await page.getByRole('main').locator('a').all();
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect((await boxOf(link)).height).toBeGreaterThanOrEqual(TOUCH_TARGET_MIN);
  });

  test('the call to action button sits under its text', async ({ page }) => {
    await openTopPage(page);
    const ctaText = await boxOf(page.locator('.lp-cta-text'));
    const ctaButton = await boxOf(page.locator('.lp-cta a.button'));
    expect(ctaButton.y).toBeGreaterThanOrEqual(ctaText.y + ctaText.height - 1);
  });
});
