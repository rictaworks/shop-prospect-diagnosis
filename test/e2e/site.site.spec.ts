import { expect, test } from '@playwright/test';
import { TOP_PAGE_H1 } from './support';

// Static site Worker (issues #111 and #112): every page, the shared navigation and the headers every response carries.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|️/u;
const OWNER_APP = 'http://localhost:18787';
const SITE = 'http://localhost:18790';
const PAGES = [
  { path: '/', title: TOP_PAGE_H1, current: null },
  { path: '/terms/', title: 'Terms of Use', current: 'Terms of Use' },
  { path: '/privacy/', title: 'Privacy Policy', current: 'Privacy Policy' },
  { path: '/operator/', title: 'Operator', current: 'Operator' },
  { path: '/ai/', title: 'AI Use', current: 'AI Use' },
];
const NAV_LINKS = 5;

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
    await expect(nav.getByRole('link')).toHaveCount(NAV_LINKS);
    if (entry.current === null) await expect(nav.locator('[aria-current]')).toHaveCount(0);
    else await expect(nav.getByRole('link', { name: entry.current })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'info@rictaworks.jp' })).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Source code (MIT)' })).toHaveAttribute(
      'href',
      'https://github.com/rictaworks/shop-prospect-diagnosis',
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /.+/);
    expect(EMOJI.test(await page.locator('body').innerText())).toBe(false);
    expect(problems).toEqual([]);
  });
}

test('a path without the trailing slash lands on the page', async ({ page }) => {
  await page.goto('/terms');
  await expect(page).toHaveURL(`${SITE}/terms/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of Use' })).toBeVisible();
});

test('every navigation link opens its page', async ({ page }) => {
  for (const entry of PAGES.filter((item) => item.current !== null)) {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: entry.current as string }).click();
    await expect(page).toHaveURL(`${SITE}${entry.path}`);
    await expect(page.getByRole('heading', { level: 1, name: entry.title })).toBeVisible();
  }
});

test('the Manual navigation link opens the manual overview', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Manual' }).click();
  await expect(page).toHaveURL(`${SITE}/manual/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
});

test('the brand link returns to the top page', async ({ page }) => {
  await page.goto('/privacy/');
  await page.getByRole('banner').getByRole('link', { name: 'Prospect Diagnosis' }).click();
  await expect(page).toHaveURL(`${SITE}/`);
});

test('the AI keys section of the top page links to the AI use page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('main').locator('a[href="/ai/"]').click();
  await expect(page).toHaveURL(`${SITE}/ai/`);
});

test('the sign-in button opens the app', async ({ page }) => {
  await page.goto('/');
  // The top page has two sign-in buttons (hero and call to action); both must point at the app.
  const buttons = page.getByRole('main').getByRole('link', { name: 'Sign in with Google' });
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) await expect(button).toHaveAttribute('href', `${OWNER_APP}/login`);
  await buttons.first().click();
  await expect(page).toHaveURL(new RegExp(`^${OWNER_APP}/`));
});

test('keyboard: the first Tab shows the skip link and Enter moves to the main content', async ({ page }) => {
  await page.goto('/terms/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${SITE}/terms/#main`);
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

test('robots.txt allows crawling', async ({ request }) => {
  const response = await request.get('/robots.txt');
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('User-agent: *');
});

test('an unknown path returns the 404 page with status 404, the navigation and the headers', async ({ page }) => {
  const problems = watchConsole(page);
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  expectSecurityHeaders(response?.headers() ?? {});
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(NAV_LINKS);
  // The browser logs the 404 status of the page itself; anything else (for example a CSP violation) is a failure.
  expect(problems.filter((text) => !text.includes('status of 404'))).toEqual([]);
  await page.getByRole('main').getByRole('link', { name: 'Back to home page' }).click();
  await expect(page).toHaveURL(`${SITE}/`);
  await expect(page.getByRole('heading', { level: 1, name: TOP_PAGE_H1 })).toBeVisible();
});

test('the headers file and the stylesheet are not served as pages', async ({ request }) => {
  expect((await request.get('/_headers')).status()).toBe(404);
  const css = await request.get('/assets/site.css');
  expect(css.status()).toBe(200);
  expect(css.headers()['content-type']).toContain('text/css');
});
