import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import settings from '../../config/settings.json';
import en from '../../src/app/i18n/en.json';
import { listFiles } from '../conventions/scanner';
import { KEY_URLS, ROOT, SITE_DIR, SITE_IDENTITY, readSite, relativeToRoot, siteHtmlFiles } from './files';

const BASE = '/shop-prospect-diagnosis/';
const MANUAL = [
  { file: 'site/manual/index.html', path: `${BASE}manual/` },
  { file: 'site/manual/getting-started/index.html', path: `${BASE}manual/getting-started/` },
  { file: 'site/manual/sales-rep/index.html', path: `${BASE}manual/sales-rep/` },
  { file: 'site/manual/owner/index.html', path: `${BASE}manual/owner/` },
  { file: 'site/manual/ai-keys/index.html', path: `${BASE}manual/ai-keys/` },
  { file: 'site/manual/stop-requests/index.html', path: `${BASE}manual/stop-requests/` },
  { file: 'site/manual/faq/index.html', path: `${BASE}manual/faq/` },
];
const SUB_NAV_RE = /<nav class="manual-nav"[\s\S]*?<\/nav>/g;
const SITE_NAV_LABEL_RE = /<nav class="site-nav" aria-label="([^"]+)"/;
const LABEL_RE = /<span class="ui-label"([^>]*)>([\s\S]*?)<\/span>/g;
const NEEDS_LABELS = ['getting-started', 'sales-rep', 'owner', 'ai-keys', 'stop-requests'];

const unescapeHtml = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function appSource(): string {
  return listFiles(resolve(ROOT, 'src/app'), ['.ts', '.tsx'])
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

function keyIsUsed(source: string, key: string): boolean {
  if (source.includes(`'${key}'`) || source.includes(`"${key}"`)) return true;
  const prefix = key.slice(0, key.lastIndexOf('.'));
  return source.includes(`\`${prefix}.\${`) || source.includes(`${prefix}.\${`);
}

/** True when some use of the key is visible text: a use that is not only an aria-label (screen-reader only). */
function keyIsVisible(source: string, key: string): boolean {
  const lines = source.split('\n').filter((line) => line.includes(`'${key}'`) || line.includes(`"${key}"`));
  if (lines.length === 0) return keyIsUsed(source, key);
  return lines.some((line) => !/aria-label(ledby)?=/.test(line));
}

function pricingUrls(): string[] {
  const urls: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'pricingUrl' && typeof child === 'string') urls.push(child);
      else walk(child);
    }
  };
  walk(settings);
  return urls;
}

/**
 * Labels whose text is shared by several screens. Each entry pins the key to the screen the sentence talks about,
 * so a label cannot silently point at the heading or button of a different screen (the text check alone cannot tell).
 */
const KEY_PINS: ReadonlyArray<readonly [file: string, before: string, key: string]> = [
  ['site/manual/sales-rep/index.html', 'Go to the ', 'reply.stop.heading'],
  ['site/manual/sales-rep/index.html', '<li>Press ', 'reply.stop.submit'],
  [
    'site/manual/sales-rep/index.html',
    'The fields are <span class="ui-label" data-i18n="leads.form.ownSiteUrl">Store website URL</span>, <span class="ui-label" data-i18n="leads.form.mapsUrl">Google Maps store URL</span>, ',
    'leads.form.tradeName',
  ],
  ['site/manual/sales-rep/index.html', 'shows the ', 'leads.detail.diagnosis.primaryIssue'],
  ['site/manual/sales-rep/index.html', 'The brief includes ', 'meeting.brief.primary'],
  ['site/manual/sales-rep/index.html', 'and the status is ', 'leads.draft.ready'],
  ['site/manual/stop-requests/index.html', 'The store opens the ', 'optOut.heading'],
  ['site/manual/stop-requests/index.html', 'The store presses ', 'optOut.submit'],
  ['site/manual/stop-requests/index.html', 'The result is ', 'optOut.done.title'],
  ['site/manual/stop-requests/index.html', 'receive a ', 'dashboard.notification.opt_out_received'],
  ['site/manual/stop-requests/index.html', 'go to the ', 'reply.stop.heading'],
  ['site/manual/owner/index.html', 'Notifications include ', 'dashboard.notification.opt_out_received'],
];

describe('user manual pages (issue 113)', () => {
  const source = appSource();

  it.each(MANUAL)('$file has one manual sub-navigation, first inside main, with its own label', ({ file }) => {
    const html = readSite(file);
    expect(html.match(SUB_NAV_RE)).toHaveLength(1);
    expect(html).toMatch(/<main id="main" class="main">\n<nav class="manual-nav" aria-label="[^"]+">/);
    const subLabel = /<nav class="manual-nav" aria-label="([^"]+)"/.exec(html)?.[1] ?? '';
    const siteLabel = SITE_NAV_LABEL_RE.exec(html)?.[1] ?? '';
    expect(subLabel).not.toBe('');
    expect(subLabel).not.toBe(siteLabel);
  });

  it('the sub-navigation is identical on all pages, lists the 7 pages in order and marks the own page', () => {
    for (const { file, path } of MANUAL) {
      const block = readSite(file).match(SUB_NAV_RE)?.[0] ?? '';
      const current = block.match(/aria-current="page"/g) ?? [];
      expect(current).toHaveLength(1);
      expect(block).toContain(`<a href="${path}" aria-current="page">`);
    }
    const stripped = MANUAL.map(({ file }) =>
      (readSite(file).match(SUB_NAV_RE)?.[0] ?? '').replace(' aria-current="page"', ''),
    );
    for (const block of stripped) expect(block).toBe(stripped[0]);
    const hrefs = [...(stripped[0] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(MANUAL.map(({ path }) => path));
    for (const path of hrefs) {
      expect((path as string).startsWith(BASE)).toBe(true);
      expect(existsSync(resolve(SITE_DIR, (path as string).slice(BASE.length), 'index.html'))).toBe(true);
    }
  });

  it('pages outside the manual have no manual sub-navigation', () => {
    for (const file of siteHtmlFiles()) {
      const name = relativeToRoot(file);
      if (!name.startsWith('site/manual/')) expect(readSite(file)).not.toContain('manual-nav');
    }
  });

  it('every ui-label carries a data-i18n key whose en.json value is exactly the visible text', () => {
    let total = 0;
    for (const { file } of MANUAL) {
      for (const match of readSite(file).matchAll(LABEL_RE)) {
        total += 1;
        const key = /^ data-i18n="([^"]+)"$/.exec(match[1] as string)?.[1];
        expect(key, `${file}: ui-label without data-i18n`).toBeDefined();
        expect(Object.hasOwn(en, key as string), `${file}: unknown key ${key}`).toBe(true);
        expect(unescapeHtml(match[2] as string), `${file}: ${key}`).toBe((en as Record<string, string>)[key as string]);
      }
    }
    expect(total).toBeGreaterThan(100);
  });

  it('every quoted key is really used by the app (no dead strings)', () => {
    for (const { file } of MANUAL) {
      for (const match of readSite(file).matchAll(/data-i18n="([^"]+)"/g)) {
        expect(keyIsUsed(source, match[1] as string), `${file}: ${match[1]} is not used under src/app`).toBe(true);
      }
    }
  });

  it.each(NEEDS_LABELS)('the %s page quotes at least 5 app labels', (slug) => {
    expect(readSite(`site/manual/${slug}/index.html`).match(LABEL_RE)?.length ?? 0).toBeGreaterThanOrEqual(5);
  });

  it('leaves no copy placeholder behind anywhere in site/', () => {
    for (const file of siteHtmlFiles()) {
      const html = readSite(file);
      expect(html).not.toContain('[[ui:');
      expect(html).not.toContain('{{ui:');
    }
  });

  it('the FAQ names the contact email, the manual has no sign-in marker and no app URLs', () => {
    expect(readSite('site/manual/faq/index.html')).toContain(`href="mailto:${SITE_IDENTITY.contactEmail}"`);
    for (const { file } of MANUAL) {
      const html = readSite(file);
      expect(html).not.toContain('/app-sign-in');
      expect(html).not.toMatch(/href="\/(?:shop-prospect-diagnosis\/)?(workspaces|settings|login|dashboard|opt-out)/);
    }
  });

  it('no manual page mentions the removed Terms, Privacy Policy or Operator pages or links to them (issue #127)', () => {
    for (const { file } of MANUAL) {
      const html = readSite(file);
      expect(html, file).not.toMatch(/Terms of Use|Privacy Policy|Operator page/i);
      expect(html, file).not.toMatch(/href="[^"]*\/(terms|privacy|operator)\//);
    }
  });

  it('the overview names the publisher and leaves each instance to its operator (issue #134)', () => {
    const html = readSite('site/manual/index.html');
    expect(html).toContain(
      `<p>Prospect Diagnosis is an open source application published by ${SITE_IDENTITY.operatorName} under the MIT License. The operator of each instance manages that instance and holds its data.</p>`,
    );
    expect(html).not.toContain('operated by rictaworks');
  });

  it('the FAQ sends instance trouble to its operator and software questions to the publisher (issue #134)', () => {
    expect(readSite('site/manual/faq/index.html')).toContain(
      `<p>For problems with a running instance, including error pages, contact the operator of that instance and provide the <span class="ui-label" data-i18n="error.requestId">Request ID</span>. For questions about the software itself, contact <a href="mailto:${SITE_IDENTITY.contactEmail}">${SITE_IDENTITY.contactEmail}</a>.</p>`,
    );
  });

  it('external links go only to the project and the key, pricing and terms pages of the providers', () => {
    const allowedOwn = new Set<string>([...pricingUrls(), ...Object.values(KEY_URLS)]);
    const terms: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value !== 'object' || value === null) return;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'termsUrl' && typeof child === 'string') terms.push(child);
        else walk(child);
      }
    };
    walk(settings);
    for (const url of terms) allowedOwn.add(url);
    for (const { file } of MANUAL) {
      for (const match of readSite(file).matchAll(/<a href="(https:\/\/[^"]+)"/g)) {
        const url = match[1] as string;
        expect(allowedOwn.has(url) || url.startsWith(SITE_IDENTITY.sourceUrl), `${file}: ${url}`).toBe(true);
      }
    }
  });

  it('the AI keys page links the configured pricing pages', () => {
    const html = readSite('site/manual/ai-keys/index.html');
    for (const url of pricingUrls()) expect(html).toContain(`<a href="${url}" rel="noopener noreferrer">`);
  });
  it('the AI keys page links to where each provider issues its key', () => {
    const html = readSite('site/manual/ai-keys/index.html');
    for (const url of Object.values(KEY_URLS)) expect(html).toContain(`<a href="${url}" rel="noopener noreferrer">`);
  });

  it('no ui-label is hidden from the counting regex (attribute order or nested tags)', () => {
    for (const { file } of MANUAL) {
      const html = readSite(file);
      expect(html.match(/class="ui-label"/g)?.length ?? 0, file).toBe(html.match(LABEL_RE)?.length ?? 0);
      for (const match of html.matchAll(LABEL_RE)) expect(match[2], file).not.toContain('<');
    }
  });

  it('every quoted key is visible text in the app, not only a screen-reader label', () => {
    for (const { file } of MANUAL) {
      for (const match of readSite(file).matchAll(/data-i18n="([^"]+)"/g)) {
        expect(keyIsVisible(source, match[1] as string), `${file}: ${match[1]} is only an aria-label in the app`).toBe(
          true,
        );
      }
    }
  });
  it.each(KEY_PINS)('%s: the label after "%s" uses the key of the screen it talks about (%s)', (file, before, key) => {
    expect(readSite(file)).toContain(`${before}<span class="ui-label" data-i18n="${key}">`);
  });
});
