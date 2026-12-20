import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SITE_DIR, SITE_IDENTITY, read, readSite } from './files';

// Product page (issue #127): site/index.html is the product page of the OSS app, built from
// app-ui/LandingPage.dc.html. These tests read site/index.html and site/assets/site.css as they are on disk.
const BASE = '/shop-prospect-diagnosis/';
const INDEX = readSite('site/index.html');
const CSS = read('site/assets/site.css');
const TOP_PAGE_H1 = 'Diagnose local stores and draft contact messages';
const REPO = SITE_IDENTITY.sourceUrl;

const SECTION_IDS = [
  'hero-title',
  'features-title',
  'spec-title',
  'screens-title',
  'get-title',
  'env-title',
  'how-title',
  'legal-title',
] as const;

const SCREENS = [
  { name: 'dashboard', caption: 'Dashboard' },
  { name: 'lead-detail', caption: 'Lead detail and diagnosis' },
  { name: 'draft-check', caption: 'Draft with send check' },
  { name: 'weekly-report', caption: 'Weekly report' },
] as const;

/** Every <section ...>...</section> block in document order (sections in this page are never nested). */
function sections(html: string): string[] {
  return [...html.matchAll(/<section\b[\s\S]*?<\/section>/g)].map((m) => m[0]);
}

function sectionById(html: string, id: string): string {
  const found = sections(html).find((block) => block.includes(`aria-labelledby="${id}"`));
  if (found === undefined) throw new Error(`no section labelled by ${id}`);
  return found;
}

function countMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

/** Visible text: tags removed, entities left as they are, whitespace collapsed. */
function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?(?:a|code|i)\b[^>]*>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function navLinks(html: string, nav: RegExp): { href: string; label: string }[] {
  const block = nav.exec(html)?.[0] ?? '';
  return [...block.matchAll(/<a\b[^>]*?\shref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({
    href: m[1] as string,
    label: visibleText(m[2] as string),
  }));
}

/** Pixel size of a PNG from its IHDR chunk (bytes 16-23, big endian). */
function pngSize(bytes: Buffer): { width: number; height: number } | undefined {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(signature)) return undefined;
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('product page structure (site/index.html)', () => {
  it('has exactly 8 labelled sections in the mock order, the hero first', () => {
    const blocks = sections(INDEX);
    expect(blocks).toHaveLength(SECTION_IDS.length);
    SECTION_IDS.forEach((id, index) => {
      expect(blocks[index], id).toContain(`aria-labelledby="${id}"`);
    });
    expect(blocks[0]).toContain('<section id="top" class="lp-band lp-band-navy lp-top"');
    expect(INDEX).toContain('<section id="get-it" class="lp-band lp-band-navy"');
    expect(INDEX).toContain('<section id="legal" class="lp-band lp-band-white"');
  });

  it('has exactly one h1 with the top page title, inside the first section, and 7 h2 headings', () => {
    expect(countMatches(INDEX, /<h1\b/g)).toBe(1);
    const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(INDEX);
    expect(h1?.[1]).toBe(TOP_PAGE_H1);
    expect(sections(INDEX)[0]).toContain('<h1 id="hero-title">');
    expect(countMatches(INDEX, /<h2\b/g)).toBe(7);
  });

  it('has the h3 counts per section: features 6, get 2, how 4, legal 3, spec 0, screens 0', () => {
    expect(countMatches(sectionById(INDEX, 'features-title'), /<h3>/g)).toBe(6);
    expect(countMatches(sectionById(INDEX, 'get-title'), /<h3>/g)).toBe(2);
    expect(countMatches(sectionById(INDEX, 'how-title'), /<h3>/g)).toBe(4);
    expect(countMatches(sectionById(INDEX, 'legal-title'), /<h3>/g)).toBe(3);
    expect(countMatches(sectionById(INDEX, 'spec-title'), /<h3\b/g)).toBe(0);
    expect(countMatches(sectionById(INDEX, 'screens-title'), /<h3\b/g)).toBe(0);
  });

  it('uses the .lp wrapper and the lp-main main element, and no card or main classes of the other pages', () => {
    expect(INDEX).toContain('<div class="page lp">');
    expect(INDEX).toMatch(/<main id="main" class="lp-main">/);
    expect(INDEX).not.toMatch(/class="(?:[^"]*\s)?card(?:\s[^"]*)?"/);
    expect(INDEX).not.toMatch(/<main id="main" class="main">/);
  });

  it('has the header navigation Manual, AI Use and GitHub, in that order, with the GitHub link external', () => {
    const header = navLinks(INDEX, /<nav class="site-nav" aria-label="[^"]+">[\s\S]*?<\/nav>/);
    expect(header.map((link) => link.href)).toEqual([`${BASE}manual/`, `${BASE}ai/`, REPO]);
    expect(header.map((link) => link.label)).toEqual(['Manual', 'AI Use', expect.stringContaining('GitHub')]);
    const external = /<a class="site-nav-external" href="([^"]+)" rel="noopener noreferrer">[\s\S]*?<\/a>/.exec(INDEX);
    expect(external?.[1]).toBe(REPO);
    expect(external?.[0]).toContain('visually-hidden');
  });

  it('renders the four screenshots in order as figures with figcaptions and fixed size, lazy loaded', () => {
    const images = [...INDEX.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(images).toHaveLength(SCREENS.length);
    const screens = sectionById(INDEX, 'screens-title');
    SCREENS.forEach((screen, index) => {
      const tag = images[index] as string;
      expect(tag).toContain(`src="${BASE}assets/screens/${screen.name}.png"`);
      expect(tag).toContain('width="1280"');
      expect(tag).toContain('height="800"');
      expect(tag).toContain('loading="lazy"');
      expect(tag).toContain('decoding="async"');
    });
    expect(countMatches(screens, /<figure class="lp-shot">/g)).toBe(SCREENS.length);
    expect(
      countMatches(screens, /<figcaption>\s*<strong>[^<]+<\/strong>\s*<span>[^<]+<\/span>\s*<\/figcaption>/g),
    ).toBe(SCREENS.length);
  });

  it('gives each screenshot a unique alt text of 1 to 125 characters that is not a placeholder or the caption', () => {
    const alts = [...INDEX.matchAll(/<img\b[^>]*alt="([^"]*)"/g)].map((m) => m[1] as string);
    expect(alts).toHaveLength(SCREENS.length);
    expect(new Set(alts).size).toBe(SCREENS.length);
    const captions = [...INDEX.matchAll(/<figcaption>\s*<strong>([^<]+)<\/strong>/g)].map((m) => m[1] as string);
    alts.forEach((alt, index) => {
      expect(alt.length, alt).toBeGreaterThan(0);
      expect(alt.length, alt).toBeLessThanOrEqual(125);
      expect(alt).not.toMatch(/placeholder|^(image|picture|photo|screenshot|image of|screenshot of)/i);
      expect(alt).not.toBe(captions[index]);
      expect(alt.toLowerCase()).toContain('sample');
    });
  });

  it('has the screenshot files with the declared pixel size', () => {
    for (const screen of SCREENS) {
      const file = resolve(SITE_DIR, 'assets/screens', `${screen.name}.png`);
      expect(existsSync(file), screen.name).toBe(true);
      expect(pngSize(readFileSync(file)), screen.name).toEqual({ width: 1280, height: 800 });
    }
  });

  it('no longer uses the hero image lp-hero.webp anywhere in site/', () => {
    expect(INDEX).not.toContain('lp-hero');
    expect(existsSync(resolve(SITE_DIR, 'assets/lp-hero.webp'))).toBe(false);
    expect(CSS).not.toContain('lp-hero-image');
  });

  it('has the get-it section with the repository and the releases links and no download', () => {
    const get = sectionById(INDEX, 'get-title');
    expect(get).toContain(`href="${REPO}"`);
    expect(get).toContain(`href="${REPO}/releases"`);
    expect(get).not.toMatch(/\bdownload\b/i);
    expect(get).not.toMatch(/\.(zip|exe|dmg|msi|tar\.gz)"/i);
  });

  it('has the environment list with the AI use link', () => {
    const env = sectionById(INDEX, 'env-title');
    expect(env).toMatch(/<ul class="lp-env-list">/);
    expect(env).toContain(`href="${BASE}ai/"`);
    expect(env).toContain('Keys are saved only in your browser.');
    expect(env).toContain('Without a key, drafts and classification can be done by hand.');
  });

  it('has the how-to steps as an ordered list of 4 cards, with npm ci in code and README and manual links', () => {
    const how = sectionById(INDEX, 'how-title');
    expect(countMatches(how, /<ol class="lp-grid lp-grid-steps">[\s\S]*?<\/ol>/g)).toBe(1);
    expect(countMatches(how, /<li class="lp-card">/g)).toBe(4);
    expect(how).toContain('<code>npm ci</code>');
    expect(how).toContain(`href="${REPO}#readme"`);
    expect(how).toContain(`href="${BASE}manual/"`);
  });

  it('has the legal section with the MIT link, a non-empty disclaimer and the contact details', () => {
    const legal = sectionById(INDEX, 'legal-title');
    expect(legal).toContain(`href="${REPO}/blob/main/LICENSE"`);
    expect(visibleText(legal)).toContain('The software is available under the MIT License.');
    const disclaimer = /<h3>[^<]*Disclaimer[^<]*<\/h3>\s*<p>([\s\S]*?)<\/p>/.exec(legal)?.[1] ?? '';
    expect(visibleText(disclaimer).length).toBeGreaterThan(0);
    expect(legal).toContain(`<dd>${SITE_IDENTITY.operatorName}</dd>`);
    expect(legal).toContain(`href="mailto:${SITE_IDENTITY.contactEmail}"`);
    expect(legal).toContain(`href="${SITE_IDENTITY.operatorUrl}"`);
  });

  it('keeps the legal labels to exactly the three contact labels, with the operator name as the only name', () => {
    const legal = sectionById(INDEX, 'legal-title');
    const terms = [...legal.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1] as string);
    expect(terms).toHaveLength(3);
    const values = [...legal.matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map((m) => visibleText(m[1] as string));
    expect(values[0]).toBe(SITE_IDENTITY.operatorName);
  });

  it('has no personal data: no phone number, postal address words, or representative label', () => {
    const footer = /<footer class="footer">[\s\S]*?<\/footer>/.exec(INDEX)?.[0] ?? '';
    const text = visibleText(`${sectionById(INDEX, 'legal-title')} ${footer}`);
    expect(text).not.toMatch(/\+?\d[\d\s().-]{8,}\d/);
    expect(text).not.toMatch(/\b(Prefecture|Chome|Street|St\.|Ave|ZIP)\b|〒/i);
    const labels = [
      ...`${sectionById(INDEX, 'legal-title')} ${footer}`.matchAll(/<(?:dt|h3)>([^<]+)<\/(?:dt|h3)>/g),
    ].map((m) => m[1] as string);
    for (const label of labels) expect(label).not.toMatch(/\b(Representative|CEO|Founder)\b/i);
  });

  it('has no sign-in button or link anywhere on the page', () => {
    expect(INDEX).not.toMatch(/\/app-sign-in|href="[^"]*\/login/);
    expect(INDEX).not.toMatch(/fa-google/);
    expect(INDEX).not.toMatch(/sign in|log in/i);
  });

  it('links to no removed pages (terms, privacy, operator)', () => {
    expect(INDEX).not.toMatch(/href="[^"]*\/(terms|privacy|operator)\//);
  });

  it('has the footer with the Questions line first and the footer navigation', () => {
    const footer = /<footer class="footer">([\s\S]*?)<\/footer>/.exec(INDEX)?.[1] ?? '';
    const firstParagraph = /<p>([\s\S]*?)<\/p>/.exec(footer)?.[1] ?? '';
    expect(firstParagraph).toContain('Questions:');
    expect(firstParagraph).toContain(`href="mailto:${SITE_IDENTITY.contactEmail}"`);
    expect(footer).toContain('<span>Prospect Diagnosis</span>');
    const nav = /<nav class="lp-footer-nav" aria-label="Footer navigation">([\s\S]*?)<\/nav>/.exec(footer)?.[1] ?? '';
    const hrefs = [...nav.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual([`${BASE}manual/`, `${BASE}ai/`, '#legal', SITE_IDENTITY.operatorUrl]);
  });

  it('has no leftover copy slot, no inline svg, style or script, and only Font Awesome icons hidden from AT', () => {
    expect(INDEX).not.toContain('{{copy:');
    expect(INDEX).not.toMatch(/<svg\b/i);
    expect(INDEX).not.toMatch(/\sstyle=/i);
    expect(INDEX).not.toMatch(/<script/i);
    const icons = [...INDEX.matchAll(/<i\b[^>]*>/g)].map((m) => m[0]);
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(icon).toMatch(/class="fa-/);
      expect(icon).toContain('aria-hidden="true"');
    }
  });

  it('has no emoji and no placeholder text', () => {
    expect(/\p{Extended_Pictographic}/u.test(INDEX)).toBe(false);
    expect(INDEX).not.toMatch(/data-picture-slot/);
    expect(INDEX).not.toMatch(/placeholder/i);
  });

  it('keeps the reused, already fact-checked sentences verbatim', () => {
    const reused = [
      'Prospect Diagnosis is a web application that helps sales representatives diagnose local stores based on observations of their public pages and draft contact messages.',
      'Store diagnosis',
      'Message drafts',
      'Code-based checks',
      'Reply classification',
      'Weekly reports',
      'Stop ledger',
      'The application never sends messages to stores.',
      'It does not collect store information automatically.',
      'Keys are never stored on the server or in the database.',
      'It has no billing feature and does not display AI prices.',
      'Keys are saved only in your browser.',
      'Without a key, drafts and classification can be done by hand.',
      'The software is available under the MIT License.',
      'Read the manual',
      'Source code (MIT)',
    ];
    const text = visibleText(INDEX);
    for (const sentence of reused) expect(text, sentence).toContain(sentence);
  });
});

describe('product page stylesheet (site/assets/site.css)', () => {
  const rootLine =
    ':root { --navy: #0a1628; --navy-2: #122245; --light: #f5f7fa; --card: #ffffff; --border: #dde3ec; --accent: #f47c20; --accent-hover: #c25a0a; --muted: #4a5b78; }';
  const rootBlock = /:root \{[^}]*\}/.exec(CSS)?.[0] ?? '';
  const outsideRoot = CSS.replace(rootBlock, '');

  it('keeps the :root token line byte-identical (no new tokens)', () => {
    expect(rootBlock).toBe(rootLine);
  });

  it('uses only the existing colors outside :root (no mock hex values, rgb, hsl or named colors)', () => {
    const hex = [...outsideRoot.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
    for (const value of hex) expect(value).toBe('#fff');
    expect(outsideRoot).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/i);
  });

  it('references only defined tokens', () => {
    const defined = new Set([...rootBlock.matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1]));
    for (const match of CSS.matchAll(/var\(--([a-z0-9-]+)\)/g)) expect(defined.has(match[1] as string)).toBe(true);
  });

  it('has a rule for every product page class used in index.html', () => {
    const classes = new Set<string>();
    for (const attr of INDEX.matchAll(/class="([^"]+)"/g)) {
      for (const name of (attr[1] as string).split(/\s+/)) {
        if (name.startsWith('lp-') || name.startsWith('button') || name === 'page' || name === 'footer') {
          classes.add(name);
        }
      }
    }
    for (const name of classes) expect(CSS).toContain(`.${name}`);
  });

  it('has the visually-hidden utility and a 44px minimum height for inline links in running text', () => {
    expect(CSS).toMatch(/\.visually-hidden\s*\{/);
    expect(CSS).toMatch(/\.lp-inline-link\s*\{[^}]*min-height:\s*44px/);
  });
});
