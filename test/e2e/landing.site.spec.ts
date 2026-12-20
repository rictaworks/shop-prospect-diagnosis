import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { TOP_PAGE_H1 } from './support';

// Product page (issue #127): site/index.html at /shop-prospect-diagnosis/ must match the layout of
// app-ui/LandingPage.dc.html at desktop (1440 x 900) and mobile (390 x 844) widths.
// The site runs on http://localhost:18790 (wrangler dev, site Worker).
const SITE = 'http://localhost:18790';
const BASE = '/shop-prospect-diagnosis/';
const SCREENSHOT_DIR = fileURLToPath(new URL('../../test/pr-issue-127/screenshots', import.meta.url));
const TOUCH_TARGET_MIN = 44;
const SECTION_IDS = [
  'hero-title',
  'features-title',
  'spec-title',
  'screens-title',
  'get-title',
  'env-title',
  'how-title',
  'legal-title',
];
const SCREEN_NAMES = ['dashboard', 'lead-detail', 'draft-check', 'weekly-report'];

type Box = { x: number; y: number; width: number; height: number };

function watchConsole(page: Page): { problems: string[]; failedResponses: string[] } {
  const problems: string[] = [];
  const failedResponses: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
  });
  return { problems, failedResponses };
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no bounding box');
  return box;
}

/**
 * Boxes of every element matching the selector, read in one browser task. Reading them one at a time lets a web font
 * that finishes loading in between move some boxes and not others: the spec list grows by 27 px when the web fonts
 * load (issue #187), which put one step box 27 px away from the other three.
 */
async function boxesOf(page: Page, selector: string): Promise<Box[]> {
  return page.evaluate((query) => {
    const g = globalThis as unknown as {
      document: {
        querySelectorAll(selectors: string): ArrayLike<{
          getBoundingClientRect(): Box;
          getClientRects(): ArrayLike<unknown>;
        }>;
      };
    };
    return Array.from(g.document.querySelectorAll(query), (element) => {
      // Like boundingBox(), refuse an element that is not rendered (display: none gives an all-zero rect).
      if (element.getClientRects().length === 0) throw new Error('element has no bounding box');
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    });
  }, selector);
}

/** Width of the document and of the viewport, read in the browser (the test tsconfig has no DOM lib). */
async function widths(page: Page): Promise<{ scroll: number; viewport: number }> {
  return page.evaluate(() => {
    const g = globalThis as unknown as { document: { documentElement: { scrollWidth: number } }; innerWidth: number };
    return { scroll: g.document.documentElement.scrollWidth, viewport: g.innerWidth };
  });
}

async function openProductPage(page: Page): Promise<{ problems: string[]; failedResponses: string[] }> {
  const watched = watchConsole(page);
  const response = await page.goto(BASE);
  expect(response?.status()).toBe(200);
  await expect(page.locator('h1')).toBeVisible();
  return watched;
}

/** Scrolls every screenshot into view so lazy images load, then waits until each one is decoded. */
async function loadAllScreens(page: Page): Promise<void> {
  const images = page.locator('figure.lp-shot img');
  const count = await images.count();
  for (let index = 0; index < count; index += 1) {
    await images.nth(index).scrollIntoViewIfNeeded();
    await expect(images.nth(index)).toHaveJSProperty('complete', true);
  }
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const { scroll, viewport } = await widths(page);
  expect(scroll).toBeLessThanOrEqual(viewport);
  for (const section of await page.locator('section').all()) {
    const box = await boxOf(section);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport + 0.5);
  }
}

function sharedChecks(viewportName: string, fileName: string): void {
  test(`${viewportName}: the page renders with 8 labelled sections, one h1 and no console errors`, async ({
    page,
  }) => {
    const { problems, failedResponses } = await openProductPage(page);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText(TOP_PAGE_H1);
    for (const id of SECTION_IDS) {
      await expect(page.locator(`section[aria-labelledby="${id}"]`)).toHaveCount(1);
    }
    await expect(page.locator('section')).toHaveCount(SECTION_IDS.length);
    await loadAllScreens(page);
    expect(problems).toEqual([]);
    expect(failedResponses).toEqual([]);
  });

  test(`${viewportName}: the page has no emoji`, async ({ page }) => {
    await openProductPage(page);
    const text = await page.locator('body').innerText();
    expect(/\p{Extended_Pictographic}/u.test(text)).toBe(false);
  });

  test(`${viewportName}: the four screenshots load at their intrinsic 1280 x 800 size`, async ({ page }) => {
    const { problems, failedResponses } = await openProductPage(page);
    const images = page.locator('figure.lp-shot img');
    await expect(images).toHaveCount(SCREEN_NAMES.length);
    await loadAllScreens(page);
    for (const [index, name] of SCREEN_NAMES.entries()) {
      const image = images.nth(index);
      await expect(image).toHaveAttribute('src', `${BASE}assets/screens/${name}.png`);
      await expect(image).toHaveJSProperty('naturalWidth', 1280);
      await expect(image).toHaveJSProperty('naturalHeight', 800);
    }
    expect(problems).toEqual([]);
    expect(failedResponses).toEqual([]);
  });

  test(`${viewportName}: no horizontal overflow and no section wider than the viewport`, async ({ page }) => {
    await openProductPage(page);
    await loadAllScreens(page);
    await expectNoHorizontalOverflow(page);
  });

  test(`${viewportName}: the page has no sign-in button or link`, async ({ page }) => {
    await openProductPage(page);
    await expect(page.getByRole('link', { name: /sign in|log in/i })).toHaveCount(0);
    await expect(page.locator('a[href*="login"]')).toHaveCount(0);
  });

  test(`${viewportName}: every visible link in the header, main and footer is at least 44 px tall`, async ({ page }) => {
    await openProductPage(page);
    for (const link of await page.locator('header a, main a, footer a').all()) {
      if (!(await link.isVisible())) continue;
      expect((await boxOf(link)).height).toBeGreaterThanOrEqual(TOUCH_TARGET_MIN);
    }
  });

  test(`${viewportName}: the header Manual and AI Use links navigate`, async ({ page }) => {
    await openProductPage(page);
    await page.locator(`header a[href="${BASE}manual/"]`).click();
    await expect(page).toHaveURL(`${SITE}${BASE}manual/`);
    await page.goto(BASE);
    await page.locator(`header a[href="${BASE}ai/"]`).click();
    await expect(page).toHaveURL(`${SITE}${BASE}ai/`);
  });

  test(`${viewportName}: the hero button links to the GitHub repository`, async ({ page }) => {
    await openProductPage(page);
    const button = page.locator('section#top a.button-lg');
    await expect(button).toHaveAttribute('href', 'https://github.com/rictaworks/shop-prospect-diagnosis');
    await expect(button).toContainText('View source on GitHub');
  });

  test(`${viewportName}: the footer legal link brings the legal section into view`, async ({ page }) => {
    await openProductPage(page);
    await page.locator('footer a[href="#legal"]').click();
    await expect(page.locator('section#legal')).toBeInViewport();
  });

  test(`${viewportName}: the legal section shows the MIT license, the disclaimer and the contact details`, async ({
    page,
  }) => {
    await openProductPage(page);
    const legal = page.locator('section#legal');
    await expect(legal).toContainText('Ricta Works');
    await expect(legal).toContainText('info@rictaworks.jp');
    await expect(legal).toContainText('https://rictaworks.jp');
    await expect(legal).toContainText('MIT License');
    await expect(legal.locator('a[href="https://github.com/rictaworks/shop-prospect-diagnosis/blob/main/LICENSE"]')).toHaveCount(1);
  });

  test(`${viewportName}: a full-page screenshot is saved for the PR`, async ({ page }) => {
    await openProductPage(page);
    await loadAllScreens(page);
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: resolve(SCREENSHOT_DIR, fileName), fullPage: true });
  });
}

test.describe('desktop 1440 x 900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  sharedChecks('desktop', 'desktop-1440.png');

  test('the features show three per row', async ({ page }) => {
    await openProductPage(page);
    const features = await boxesOf(page, '.lp-grid-features > li');
    expect(features).toHaveLength(6);
    expect(Math.abs((features[0] as Box).y - (features[2] as Box).y)).toBeLessThan(1);
    expect((features[3] as Box).y).toBeGreaterThan((features[0] as Box).y);
  });

  test('the screenshots show two per row', async ({ page }) => {
    await openProductPage(page);
    const shots = await boxesOf(page, 'figure.lp-shot');
    expect(shots).toHaveLength(4);
    expect(Math.abs((shots[0] as Box).y - (shots[1] as Box).y)).toBeLessThan(1);
    expect((shots[2] as Box).y).toBeGreaterThan((shots[0] as Box).y);
  });

  test('the four how-to steps share one row', async ({ page }) => {
    await openProductPage(page);
    const steps = await boxesOf(page, '.lp-grid-steps > li');
    expect(steps).toHaveLength(4);
    for (const step of steps) expect(Math.abs(step.y - (steps[0] as Box).y)).toBeLessThan(1);
  });

  test('the three legal items share one row', async ({ page }) => {
    await openProductPage(page);
    const items = await boxesOf(page, '.lp-grid-legal > .lp-legal-item');
    expect(items).toHaveLength(3);
    for (const item of items) expect(Math.abs(item.y - (items[0] as Box).y)).toBeLessThan(1);
  });

  test('the specification term sits left of its description', async ({ page }) => {
    await openProductPage(page);
    const term = await boxOf(page.locator('.lp-spec-row dt').first());
    const description = await boxOf(page.locator('.lp-spec-row dd').first());
    expect(description.x).toBeGreaterThan(term.x + term.width - 1);
    expect(Math.abs(description.y - term.y)).toBeLessThan(40);
  });

  test('the footer nav is right of the footer info and the header nav is on the brand row', async ({ page }) => {
    await openProductPage(page);
    const info = await boxOf(page.locator('.lp-footer-info'));
    const footerNav = await boxOf(page.locator('nav.lp-footer-nav'));
    expect(footerNav.x).toBeGreaterThan(info.x + info.width - 1);
    const brand = await boxOf(page.locator('header .brand'));
    const siteNav = await boxOf(page.locator('header nav.site-nav'));
    expect(Math.abs(siteNav.y - brand.y)).toBeLessThan(brand.height);
  });
});

test.describe('mobile 390 x 844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  sharedChecks('mobile', 'mobile-390.png');

  test('every grid is one column', async ({ page }) => {
    await openProductPage(page);
    const selectors = [
      '.lp-grid-features > li',
      '.lp-grid-steps > li',
      '.lp-grid-legal > .lp-legal-item',
      'figure.lp-shot',
      '.lp-grid-get > .lp-get-card',
    ];
    for (const selector of selectors) {
      const boxes = await Promise.all((await page.locator(selector).all()).map(boxOf));
      expect(boxes.length, selector).toBeGreaterThan(1);
      for (const box of boxes) expect(Math.abs(box.x - (boxes[0] as Box).x), selector).toBeLessThan(1);
    }
  });

  test('the specification term sits above its description', async ({ page }) => {
    await openProductPage(page);
    const term = await boxOf(page.locator('.lp-spec-row dt').first());
    const description = await boxOf(page.locator('.lp-spec-row dd').first());
    expect(description.y).toBeGreaterThanOrEqual(term.y + term.height - 1);
  });

  test('each screenshot fits the 390 px viewport', async ({ page }) => {
    await openProductPage(page);
    for (const image of await page.locator('figure.lp-shot img').all()) {
      expect((await boxOf(image)).width).toBeLessThanOrEqual(358 + 1);
    }
  });
});
