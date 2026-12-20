import { expect, test as base, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Shared helpers for the E2E specs (issue #24). Everything here drives the real screens through the browser.
// Fake credentials and reply text used only to prove that they never come back in HTML or in the server logs.
export const SENTINEL = {
  geminiKey: 'gemini-e2e-fake-key-do-not-use-0123456789',
  jevKey: 'jev-e2e-fake-key-do-not-use-0123456789',
  replyText: 'E2EREPLYTEXT-sentinel-please-send-the-details-to-me',
} as const;

// The top page h1 (issue #119). Matches the top page hero h1 in site/index.html.
export const TOP_PAGE_H1 = 'Diagnose local stores and draft contact messages';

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

/** The page itself never scrolls sideways (issue #132); a wide table may scroll inside its own box. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => {
    const view = globalThis as unknown as {
      document: { documentElement: { scrollWidth: number; clientWidth: number } };
    };
    const root = view.document.documentElement;
    return { scroll: root.scrollWidth, client: root.clientWidth };
  });
  expect(widths.scroll, `page width at ${page.url()}`).toBeLessThanOrEqual(widths.client);
}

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

// The sender name of the seeded workspace (scripts/dev-seed.sql; screens.owner.spec.ts saves the same value).
export const SENDER_NAME = 'Sample Sender Co.';
// One observation point tied to ELIGIBLE_FIT_PLAN D2 = 6 (requirements 5.1 item 2, 5.3 claims).
export const CLAIM_SENTENCE = 'Googleマップの写真は6枚でした。';
// The meeting request with the optional-reply phrase of config/rules.json (requirements 5.1 item 5).
export const REQUEST_SENTENCE = '15分ほどオンラインでご説明できればと思います。返信は任意です。';

/**
 * Builds a message that passes every F5 check (requirements 5.1 / 5.3) on the lead page that is open, and saves it.
 * Starts a hand-written draft if there is none. The addressee line and every fixed element (sender block, stop link)
 * of the current text are kept, so a stop-page token already read from the draft stays valid. Anything written
 * between the addressee and the sender name is replaced: the sender name must come first (sender_intro), then one
 * observation point (claim_count, with its claim row) and the request with the optional-reply phrase.
 */
export async function writeSendableDraft(page: Page): Promise<void> {
  await composeDraft(page, {});
  // Exact: "Not ready to send" must not satisfy it.
  await expect(page.getByText('Ready to send', { exact: true })).toBeVisible();
  for (const rule of ['claim_count', 'sender_intro', 'optional_reply']) {
    await expect(page.locator(`[data-rule="${rule}"]`)).toHaveClass(/check-pass/);
  }
}

export type DraftParts = { sentence?: string; claim?: { sentence: string; itemId: string; figure: string } };

/**
 * The text and claim row of writeSendableDraft, saved and checked without judging the result, so a spec can change
 * one part (the sentence in the text, the claim row) and see which check fails.
 */
export async function composeDraft(page: Page, parts: DraftParts): Promise<void> {
  const box = page.locator('#draft-text');
  if ((await box.count()) === 0) await page.getByRole('button', { name: 'Write by hand' }).click();
  const lines = (await box.inputValue()).split('\n');
  const senderAt = lines.indexOf(SENDER_NAME);
  expect(senderAt, 'the draft carries the sender name line').toBeGreaterThan(0);
  const sentence = parts.sentence ?? CLAIM_SENTENCE;
  const claim = parts.claim ?? { sentence: CLAIM_SENTENCE, itemId: 'D2', figure: '6' };
  // The fixed elements after the sender name are the seeded sender URLs and the stop link; prose written earlier is dropped.
  const fixed = lines.slice(senderAt + 1).filter((line) => /^https?:\/\//.test(line));
  const text = [lines[0], '', SENDER_NAME, '', sentence, '', REQUEST_SENTENCE, '', ...fixed].join('\n');
  await box.fill(text);
  await page.locator('input[name=claimSentence]').first().fill(claim.sentence);
  await page.locator('select[name=claimItemId]').first().selectOption(claim.itemId);
  await page.locator('input[name=claimFigure]').first().fill(claim.figure);
  await page.getByRole('button', { name: 'Save and check' }).click();
}

/** writeSendableDraft, then Mark as sent: the lead is Contacted. */
export async function sendCleanMessage(page: Page): Promise<void> {
  await writeSendableDraft(page);
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText('Marked as sent. The message is locked.')).toBeVisible();
  await expect(stateBadge(page)).toHaveText('Contacted');
}

export function stateBadge(page: Page) {
  return page.locator('.state-badge');
}

/** Reads a server log written by the webServer command (see playwright.config.ts). */
export function readServerLog(name: (typeof SERVER_LOGS)[number]): string {
  return readFileSync(`${LOG_DIR}/${name}.log`, 'utf8');
}
