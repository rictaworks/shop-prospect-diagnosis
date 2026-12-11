import { expect, test } from '@playwright/test';

// Static site Worker (issue #111): the top page, the 404 page and the headers every response carries.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|️/u;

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

test('the top page is served with the app design, no script and the security headers', async ({ page }) => {
  const problems = watchConsole(page);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  expectSecurityHeaders(response?.headers() ?? {});
  await expect(page.getByRole('heading', { level: 1, name: 'Prospect Diagnosis' })).toBeVisible();
  // site.css applied: the app's light background token.
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 250)');
  await expect(page.locator('script')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'info@rictaworks.jp' })).toBeVisible();
  expect(EMOJI.test(await page.locator('body').innerText())).toBe(false);
  expect(problems).toEqual([]);
});

test('an unknown path returns the 404 page with status 404 and the headers', async ({ page }) => {
  const problems = watchConsole(page);
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  expectSecurityHeaders(response?.headers() ?? {});
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  // The browser logs the 404 status of the page itself; anything else (for example a CSP violation) is a failure.
  expect(problems.filter((text) => !text.includes('status of 404'))).toEqual([]);
  await page.getByRole('link', { name: 'Back to top' }).click();
  await expect(page).toHaveURL('http://localhost:18790/');
  await expect(page.getByRole('heading', { level: 1, name: 'Prospect Diagnosis' })).toBeVisible();
});

test('the headers file and the stylesheet are not served as pages', async ({ request }) => {
  expect((await request.get('/_headers')).status()).toBe(404);
  const css = await request.get('/assets/site.css');
  expect(css.status()).toBe(200);
  expect(css.headers()['content-type']).toContain('text/css');
});
