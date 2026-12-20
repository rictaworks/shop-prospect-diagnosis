import { identity } from './site-identity';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const en: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), 'src/app/i18n/en.json'), 'utf8'));

// User manual (issue #113): every page, the shared and manual navigation, and the app labels the manual quotes.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|️/u;
const SITE = 'http://localhost:18790';
const BASE = '/shop-prospect-diagnosis/';
const PAGES = [
  { path: `${BASE}manual/`, link: 'Overview', h1: 'Overview' },
  { path: `${BASE}manual/getting-started/`, link: 'Getting started', h1: 'Getting started' },
  { path: `${BASE}manual/sales-rep/`, link: 'Sales rep guide', h1: 'Sales rep guide' },
  { path: `${BASE}manual/owner/`, link: 'Owner guide', h1: 'Owner guide' },
  { path: `${BASE}manual/ai-keys/`, link: 'AI keys', h1: 'AI keys' },
  { path: `${BASE}manual/stop-requests/`, link: 'Stop requests', h1: 'Stop requests' },
  { path: `${BASE}manual/faq/`, link: 'FAQ', h1: 'Frequently Asked Questions' },
];

function expectSecurityHeaders(headers: Record<string, string>): void {
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['content-security-policy']).not.toContain('unsafe-inline');
  expect(headers['strict-transport-security']).toContain('max-age=31536000');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['set-cookie']).toBeUndefined();
}

for (const entry of PAGES) {
  test(`${entry.path} renders with both navigations, no script, no emoji and the security headers`, async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    page.on('pageerror', (error) => problems.push(error.message));
    const response = await page.goto(entry.path);
    expect(response?.status()).toBe(200);
    expectSecurityHeaders(response?.headers() ?? {});
    await expect(page.getByRole('heading', { level: 1, name: entry.h1 })).toBeVisible();
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('script')).toHaveCount(0);
    const siteNav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(siteNav.getByRole('link')).toHaveCount(2);
    await expect(siteNav.getByRole('link', { name: 'Manual' })).toHaveAttribute(
      'aria-current',
      entry.path === `${BASE}manual/` ? 'page' : 'true',
    );
    const subNav = page.getByRole('navigation', { name: 'Manual navigation' });
    await expect(subNav).toBeVisible();
    await expect(subNav.getByRole('link')).toHaveCount(PAGES.length);
    await expect(subNav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(subNav.getByRole('link', { name: entry.link, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /.+/);
    expect(EMOJI.test(await page.locator('body').innerText())).toBe(false);
    expect(problems).toEqual([]);
  });
}

test('the Manual link opens the overview and every sub-navigation link opens its page', async ({ page }) => {
  await page.goto(BASE);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Manual' }).click();
  await expect(page).toHaveURL(`${SITE}${BASE}manual/`);
  for (const entry of PAGES) {
    await page.goto(`${BASE}manual/`);
    await page
      .getByRole('navigation', { name: 'Manual navigation' })
      .getByRole('link', { name: entry.link, exact: true })
      .click();
    await expect(page).toHaveURL(`${SITE}${entry.path}`);
    await expect(page.getByRole('heading', { level: 1, name: entry.h1 })).toBeVisible();
  }
});

test('a manual path without the trailing slash lands on the page', async ({ page }) => {
  await page.goto(`${BASE}manual/faq`);
  await expect(page).toHaveURL(`${SITE}${BASE}manual/faq/`);
  await expect(page.getByRole('heading', { level: 1, name: 'Frequently Asked Questions' })).toBeVisible();
});

test('every app label quoted in the manual equals its en.json value', async ({ page }) => {
  let total = 0;
  for (const entry of PAGES) {
    await page.goto(entry.path);
    const labels = await page
      .locator('span.ui-label')
      .evaluateAll((nodes) =>
        nodes.map((node) => ({ key: node.getAttribute('data-i18n') ?? '', text: node.textContent ?? '' })),
      );
    for (const label of labels) {
      expect(Object.hasOwn(en, label.key), `${entry.path}: unknown key ${label.key}`).toBe(true);
      expect(label.text, `${entry.path}: ${label.key}`).toBe(en[label.key]);
    }
    total += labels.length;
  }
  expect(total).toBeGreaterThan(100);
});

test('the FAQ mail link and the AI keys pricing links point at the right places', async ({ page }) => {
  await page.goto(`${BASE}manual/faq/`);
  await expect(page.getByRole('main').getByRole('link', { name: identity.contactEmail })).toHaveAttribute(
    'href',
    `mailto:${identity.contactEmail}`,
  );
  await page.goto(`${BASE}manual/ai-keys/`);
  await expect(page.getByRole('main').getByRole('link', { name: 'https://ai.google.dev/pricing' })).toHaveAttribute(
    'rel',
    'noopener noreferrer',
  );
});

test('keyboard: the first Tab on a manual page shows the skip link', async ({ page }) => {
  await page.goto(`${BASE}manual/owner/`);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
});

test('the overview has the page title Manual and the AI keys page links to where each key is issued', async ({
  page,
}) => {
  await page.goto(`${BASE}manual/`);
  await expect(page).toHaveTitle('Manual - Prospect Diagnosis');
  await page.goto(`${BASE}manual/ai-keys/`);
  await expect(page.locator('main a[href="https://aistudio.google.com/apikey"]')).toBeVisible();
  await expect(page.locator('main a[href="https://console.typesafe.ai/keys"]')).toBeVisible();
});
