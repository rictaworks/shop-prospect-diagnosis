import { expect, test as base, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Shared helpers for the E2E specs (issue #24). Everything here drives the real screens through the browser.
// Fake credentials and reply text used only to prove that they never come back in HTML or in the server logs.
export const SENTINEL = {
  geminiKey: 'AIzaSyE2eFakeKeyDoNotUse0123456789abcdef',
  jevKey: 'jev-e2e-fake-key-do-not-use-0123456789',
  replyText: 'E2EREPLYTEXT-sentinel-please-send-the-details-to-me',
} as const;

export const WORKSPACE = 'dev-workspace';
export const WORKSPACE_PATH = `/workspaces/${WORKSPACE}`;
export const LOG_DIR = '.wrangler/e2e';
export const SERVER_LOGS = ['owner', 'rep', 'admin'] as const;

// Pictographs and emoji presentation. Font Awesome icons are CSS classes, so none may appear in text.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|️/u;

/** Browser-side global as seen from page.evaluate callbacks (the test tsconfig has no DOM lib). */
export type BrowserGlobal = {
  localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
};

export type Global = { dialogs: string[]; htmlBodies: { url: string; body: string }[] };

// A page fixture that applies the global checks to every test: no native dialog is ever opened, and every HTML
// document the server returned has no emoji, no fake key value and no pasted reply text.
export const test = base.extend<{ global: Global }>({
  global: async ({ page }, use) => {
    const state: Global = { dialogs: [], htmlBodies: [] };
    page.on('dialog', (dialog) => {
      state.dialogs.push(`${dialog.type()}:${dialog.message()}`);
      void dialog.dismiss();
    });
    page.on('response', (response) => {
      const type = response.headers()['content-type'] ?? '';
      if (!type.includes('text/html')) return;
      // Only pages served by the app under test; third-party hosts are not ours to judge.
      if (new URL(response.url()).hostname !== 'localhost') return;
      void response
        .text()
        .then((body) => state.htmlBodies.push({ url: response.url(), body }))
        .catch(() => undefined);
    });
    await use(state);
    // Let in-flight body reads settle, then judge.
    await page.waitForTimeout(100);
    expect(state.dialogs, 'native alert/confirm/prompt must never open').toEqual([]);
    for (const { url, body } of state.htmlBodies) {
      expect(EMOJI.test(body), `emoji in HTML of ${url}`).toBe(false);
      // CSP forbids inline style attributes; styles live in the nonce'd <style> block.
      expect(/<[a-z][^>]*\sstyle="/i.test(body), `inline style attribute in HTML of ${url}`).toBe(false);
      for (const secret of Object.values(SENTINEL)) {
        expect(body.includes(secret), `secret/reply text in HTML of ${url}`).toBe(false);
      }
    }
  },
});
export { expect };

export function runId(): string {
  return Date.now().toString(36);
}

export function todayJst(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

export function dayFromNowJst(days: number): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date(Date.now() + days * 86_400_000));
}

export type Observed = { answer?: string; value?: string };
export type ObservationPlan = Record<string, string>;

/** Registers a store as the signed-in Rep and returns the lead page URL (path). */
export async function registerStore(
  page: Page,
  input: { host: string; name: string; industry?: string; municipality?: string; useMaps?: boolean },
): Promise<string> {
  await page.goto(`${WORKSPACE_PATH}/leads/new`);
  if (input.useMaps === true) await page.locator('#mapsUrl').fill(`https://maps.google.com/?cid=${input.host}`);
  else await page.locator('#ownSiteUrl').fill(`https://${input.host}/`);
  await page.locator('#tradeName').fill(input.name);
  await page.locator('#municipality').fill(input.municipality ?? 'Setagaya');
  await page.locator('#industry').selectOption(input.industry ?? 'hair_salon');
  await page.getByRole('button', { name: 'Register store' }).click();
  await page.waitForURL(/leads\?registered=1/);
  await page.getByRole('link', { name: new RegExp(input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}

const SELECT_ITEMS = ['M1'];
const VALUE_ITEMS = ['D2', 'D4', 'C1', 'C2', 'C3'];

/**
 * Fills observations. plan maps item id -> answer (yes/no/unconfirmed/store_site/...) or a typed value.
 * Every confirmed item gets the store's own page as evidence and today as the observed date.
 */
export async function fillObservations(
  page: Page,
  evidenceUrl: string,
  plan: ObservationPlan,
  observedOn: string = todayJst(),
): Promise<void> {
  for (const [id, raw] of Object.entries(plan)) {
    if (SELECT_ITEMS.includes(id)) await page.locator(`select[name=answer_${id}]`).selectOption(raw);
    else if (VALUE_ITEMS.includes(id)) await page.locator(`input[name=value_${id}]`).fill(raw);
    else await page.locator(`input[name=answer_${id}][value=${raw}]`).check();
    if (raw !== 'unconfirmed') {
      await page.locator(`input[name=url_${id}]`).fill(evidenceUrl);
      await page.locator(`input[name=date_${id}]`).fill(observedOn);
    }
  }
}

export async function saveObservations(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save and diagnose' }).click();
  await page.waitForLoadState('load');
}

export const ELIGIBLE_FIT_PLAN: ObservationPlan = {
  E1: 'no',
  E2: 'no',
  E3: 'no',
  M1: 'store_site',
  M2: 'yes',
  D1: 'no',
  D2: '6',
  D3: 'yes',
};

/** A Rep registers a store, observes it as eligible with discovery as the main issue, and lands on its page. */
export async function createEligibleLead(page: Page, name: string, host: string): Promise<string> {
  const path = await registerStore(page, { host, name });
  await fillObservations(page, `https://${host}/`, ELIGIBLE_FIT_PLAN);
  await saveObservations(page);
  return path;
}

export function stateBadge(page: Page) {
  return page.locator('.state-badge');
}

/** Reads a server log written by the webServer command (see playwright.config.ts). */
export function readServerLog(name: (typeof SERVER_LOGS)[number]): string {
  return readFileSync(`${LOG_DIR}/${name}.log`, 'utf8');
}
