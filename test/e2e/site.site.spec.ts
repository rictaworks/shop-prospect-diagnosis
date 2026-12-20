import { identity } from './site-identity';
import { expect, test } from '@playwright/test';
import { TOP_PAGE_H1 } from './support';

// Static site Worker (issues #111, #112 and #125): the product page and its sub pages under /shop-prospect-diagnosis/,
// the shared navigation and the headers every response carries. The Worker runs on http://localhost:18790.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|️/u;
const SITE = 'http://localhost:18790';
const BASE = '/shop-prospect-diagnosis/';
const PAGES = [
  { path: BASE, title: TOP_PAGE_H1, current: null, links: 3 },
  { path: `${BASE}ai/`, title: 'AI Use', current: 'AI Use', links: 2 },
];
// The product page adds the external GitHub link to the shared Manual and AI Use links (issue #127).
const NAV_LINKS = 2;

function watchConsole(page: import('@playwright/test').Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

function expectSecurityHeaders(headers: Record<string, string>): void {
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['content-security-policy']).not.toContain('unsafe-inline');
  expect(headers['strict-transport-security']).toContain('max-age=31536000');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['set-cookie']).toBeUndefined();
}

for (const entry of PAGES) {
  test(`${entry.path} renders with the navigation, no script, no emoji and the security headers`, async ({ page }) => {
    const problems = watchConsole(page);
    const response = await page.goto(entry.path);
    expect(response?.status()).toBe(200);
    expectSecurityHeaders(response?.headers() ?? {});
    await expect(page.getByRole('heading', { level: 1, name: entry.title })).toBeVisible();
    await expect(page.locator('h1')).toHaveCount(1);
    // site.css applied: the app's light background token.
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 250)');
    await expect(page.locator('script')).toHaveCount(0);
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav.getByRole('link')).toHaveCount(entry.links);
    if (entry.current === null) await expect(nav.locator('[aria-current]')).toHaveCount(0);
    else await expect(nav.getByRole('link', { name: entry.current })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('contentinfo').getByRole('link', { name: identity.contactEmail })).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Source code (MIT)' })).toHaveAttribute(
      'href',
      identity.sourceUrl,
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /.+/);
    expect(EMOJI.test(await page.locator('body').innerText())).toBe(false);
    expect(problems).toEqual([]);
  });
}

// Fails today: the path without the slash is not under the base at all (it would reach the main site).
test('a path without the trailing slash lands on the AI use page', async ({ page }) => {
  await page.goto(`${BASE}ai`);
  await expect(page).toHaveURL(`${SITE}${BASE}ai/`);
  await expect(page.getByRole('heading', { level: 1, name: 'AI Use' })).toBeVisible();
});

// _headers needs its own rule for this URL: the rule for the paths below the base does not match it (issue #157).
test('the base path without the trailing slash redirects with the security headers', async ({ request }) => {
  const response = await request.get(BASE.slice(0, -1), { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers()['location']).toBe(BASE);
  expectSecurityHeaders(response.headers());
});

test('every navigation link opens its page', async ({ page }) => {
  for (const entry of PAGES.filter((item) => item.current !== null)) {
    await page.goto(BASE);
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: entry.current as string })
      .click();
    await expect(page).toHaveURL(`${SITE}${entry.path}`);
    await expect(page.getByRole('heading', { level: 1, name: entry.title })).toBeVisible();
  }
});

test('the Manual navigation link opens the manual overview', async ({ page }) => {
  await page.goto(BASE);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Manual' }).click();
  await expect(page).toHaveURL(`${SITE}${BASE}manual/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
});

test('the brand link returns to the top page of the product', async ({ page }) => {
  await page.goto(`${BASE}ai/`);
  await page.getByRole('banner').getByRole('link', { name: 'Prospect Diagnosis' }).click();
  await expect(page).toHaveURL(`${SITE}${BASE}`);
});

test('the AI keys section of the top page links to the AI use page', async ({ page }) => {
  await page.goto(BASE);
  await page.getByRole('main').locator(`a[href="${BASE}ai/"]`).click();
  await expect(page).toHaveURL(`${SITE}${BASE}ai/`);
});

// Fails today: the top page still has two sign-in buttons that open the app.
test('the top page has no sign-in button and no link to the app', async ({ page }) => {
  await page.goto(BASE);
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveCount(0);
  await expect(page.locator('a[href*="/login"]')).toHaveCount(0);
  await expect(page.locator('a[href*="/app-sign-in"]')).toHaveCount(0);
});

test('keyboard: the first Tab shows the skip link and Enter moves to the main content', async ({ page }) => {
  await page.goto(`${BASE}ai/`);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${SITE}${BASE}ai/#main`);
});

test('no page opens a native dialog', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  for (const entry of PAGES) await page.goto(entry.path);
  expect(dialogs).toEqual([]);
});

test('robots.txt under the base allows the product page', async ({ request }) => {
  const response = await request.get(`${BASE}robots.txt`);
  expect(response.status()).toBe(200);
  const text = await response.text();
  expect(text).toContain('User-agent: *');
  expect(text).toContain(`Allow: ${BASE}`);
});

// Fails today: the legal pages still exist and the root is served by this Worker.
test('the removed legal pages and paths outside the base return 404', async ({ request }) => {
  for (const path of [
    `${BASE}terms/`,
    `${BASE}privacy/`,
    `${BASE}operator/`,
    '/',
    '/manual/',
    '/assets/site.css',
    '/terms/',
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test('an unknown path under the base returns the 404 page with status 404, the navigation and the headers', async ({
  page,
}) => {
  const problems = watchConsole(page);
  const response = await page.goto(`${BASE}no-such-page`);
  expect(response?.status()).toBe(404);
  expectSecurityHeaders(response?.headers() ?? {});
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(NAV_LINKS);
  // The browser logs the 404 status of the page itself; anything else (for example a CSP violation) is a failure.
  expect(problems.filter((text) => !text.includes('status of 404'))).toEqual([]);
  await page.getByRole('main').getByRole('link', { name: 'Back to home page' }).click();
  await expect(page).toHaveURL(`${SITE}${BASE}`);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
});

// The product page (issue #127) shows the four app screenshots; the old hero image is gone.
test('the headers file is not served and the stylesheet and the four screenshots under the base load', async ({
  page,
  request,
}) => {
  expect((await request.get('/_headers')).status()).toBe(404);
  expect((await request.get(`${BASE}_headers`)).status()).toBe(404);
  const css = await request.get(`${BASE}assets/site.css`);
  expect(css.status()).toBe(200);
  expect(css.headers()['content-type']).toContain('text/css');
  expect((await request.get(`${BASE}assets/lp-hero.webp`)).status()).toBe(404);
  const failed: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(BASE);
  const shots = page.locator('figure.lp-shot img');
  await expect(shots).toHaveCount(4);
  for (const index of [0, 1, 2, 3]) {
    await shots.nth(index).scrollIntoViewIfNeeded();
    await expect(shots.nth(index)).toHaveJSProperty('complete', true);
    await expect(shots.nth(index)).toHaveJSProperty('naturalWidth', 1280);
  }
  expect(failed).toEqual([]);
});
