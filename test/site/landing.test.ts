import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SITE_DIR, read } from './files';

// Top page (issue #119): the landing page rebuilt from app-ui/LandingPage.dc.html.
// These tests read site/index.html and site/assets/site.css as they are on disk (no build step).
const BASE = '/shop-prospect-diagnosis/';
const INDEX = read('site/index.html');
const CSS = read('site/assets/site.css');
const HERO_IMAGE = resolve(SITE_DIR, 'assets/lp-hero.webp');
const HERO_IMAGE_BYTES_MAX = 204_800;

const SECTION_IDS = ['how-title', 'features-title', 'not-title', 'keys-title', 'cta-title'] as const;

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

function navLinks(html: string, nav: RegExp): { href: string; label: string }[] {
  const block = nav.exec(html)?.[0] ?? '';
  return [...block.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => ({
    href: m[1] as string,
    label: m[2] as string,
  }));
}

/** Parses the pixel size of a WebP file from its RIFF header (VP8, VP8L and VP8X chunks). */
function webpSize(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 30) return undefined;
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return undefined;
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') {
    // Lossy: 3-byte frame tag, 3-byte start code (9d 01 2a), then 14-bit width and height (little endian).
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    // Lossless: signature byte 0x2f, then width-1 (14 bits) and height-1 (14 bits) packed little endian.
    if (bytes[20] !== 0x2f) return undefined;
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    // Extended: canvas width-1 and height-1 as 24-bit little endian integers at offsets 24 and 27.
    const width = bytes.readUIntLE(24, 3) + 1;
    const height = bytes.readUIntLE(27, 3) + 1;
    return { width, height };
  }
  return undefined;
}

describe('landing page structure (site/index.html)', () => {
  it('has the hero first, then the five labelled sections in the mock order', () => {
    const blocks = sections(INDEX);
    expect(blocks).toHaveLength(SECTION_IDS.length + 1);
    expect(blocks[0]).toMatch(/^<section class="lp-band lp-band-navy lp-hero">/);
    expect(blocks[0]).toContain('<h1>');
    SECTION_IDS.forEach((id, index) => {
      expect(blocks[index + 1]).toContain(`aria-labelledby="${id}"`);
      expect(blocks[index + 1]).toContain(`<h2 id="${id}">`);
    });
  });

  it('has exactly one plain h1 (no attributes), inside the hero, and five h2 headings', () => {
    expect(countMatches(INDEX, /<h1>/g)).toBe(1);
    expect(countMatches(INDEX, /<h1\b[^>]*>/g)).toBe(1);
    expect(countMatches(INDEX, /<h2\b/g)).toBe(SECTION_IDS.length);
    expect(sections(INDEX)[0]).toContain('<h1>');
  });

  it('has the h3 counts of the mock per section: how 4, features 6, not 4', () => {
    expect(countMatches(sectionById(INDEX, 'how-title'), /<h3>/g)).toBe(4);
    expect(countMatches(sectionById(INDEX, 'features-title'), /<h3>/g)).toBe(6);
    expect(countMatches(sectionById(INDEX, 'not-title'), /<h3>/g)).toBe(4);
  });

  it('uses the .lp wrapper and the lp-main main element, and no card or main classes of the other pages', () => {
    expect(INDEX).toContain('<div class="page lp">');
    expect(INDEX).toMatch(/<main id="main" class="lp-main">/);
    expect(INDEX).not.toMatch(/class="(?:[^"]*\s)?card(?:\s[^"]*)?"/);
    expect(INDEX).not.toMatch(/<main id="main" class="main">/);
  });

  it('has the steps as an ordered list and the features and not-do items as lists', () => {
    expect(INDEX).toMatch(/<ol class="lp-grid lp-grid-steps">/);
    expect(countMatches(INDEX, /<ol class="lp-grid lp-grid-steps">[\s\S]*?<\/ol>/g)).toBe(1);
    expect(INDEX).toMatch(/<ul class="lp-grid lp-grid-features">/);
    expect(INDEX).toMatch(/<ul class="lp-grid lp-grid-not">/);
    // 4 steps and 6 features are both cards (lp-card); the 4 not-do items are lp-not-item.
    expect(countMatches(INDEX, /<li class="lp-card/g)).toBe(4 + 6);
    expect(countMatches(INDEX, /<li class="lp-not-item">/g)).toBe(4);
  });

  it('labels the footer navigation differently from the header navigation, with the same links in the same order', () => {
    const header = navLinks(INDEX, /<nav class="site-nav" aria-label="[^"]+">[\s\S]*?<\/nav>/);
    const footerBlock = /<nav class="lp-footer-nav" aria-label="([^"]+)">([\s\S]*?)<\/nav>/.exec(INDEX);
    expect(footerBlock).not.toBeNull();
    expect(footerBlock?.[1]).not.toBe('Main navigation');
    const footer = [...(footerBlock?.[2] ?? '').matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => ({
      href: m[1] as string,
      label: m[2] as string,
    }));
    // Fails today: the header has five links (two legal pages and Operator are removed by this change).
    expect(header).toHaveLength(2);
    expect(footer).toEqual(header);
  });

  it('has the footer first paragraph as the Questions line and the brand span', () => {
    const footer = /<footer class="footer">([\s\S]*?)<\/footer>/.exec(INDEX)?.[1] ?? '';
    const firstParagraph = /<p>([\s\S]*?)<\/p>/.exec(footer)?.[1] ?? '';
    expect(firstParagraph).toContain('Questions:');
    expect(firstParagraph).toContain('href="mailto:info@rictaworks.jp"');
    expect(footer).toContain('<span>Prospect Diagnosis</span>');
  });

  it('links the manual and the AI keys pages from the main content, and each target page exists', () => {
    const main = /<main id="main"[\s\S]*?<\/main>/.exec(INDEX)?.[0] ?? '';
    for (const [href, target] of [
      [`${BASE}manual/`, 'manual/index.html'],
      [`${BASE}manual/ai-keys/`, 'manual/ai-keys/index.html'],
      [`${BASE}ai/`, 'ai/index.html'],
    ] as const) {
      expect(main).toContain(`href="${href}"`);
      expect(existsSync(resolve(SITE_DIR, target))).toBe(true);
    }
  });

  // Fails today: the hero and the call to action both link to /app-sign-in.
  it('has no sign-in button and no link to the app, and keeps the manual link in the hero and the call to action heading', () => {
    expect(INDEX).not.toContain('/app-sign-in');
    expect(INDEX).not.toContain('Sign in with Google');
    expect(INDEX).not.toMatch(/fa-google/);
    expect(sections(INDEX)[0]).toContain(`href="${BASE}manual/"`);
    expect(sectionById(INDEX, 'cta-title')).toContain('<h2 id="cta-title">');
  });

  it('uses Font Awesome icons only, each hidden from assistive technology, and no inline SVG', () => {
    expect(INDEX).not.toMatch(/<svg\b/i);
    const icons = [...INDEX.matchAll(/<i\b[^>]*>/g)].map((m) => m[0]);
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(icon).toMatch(/class="fa-/);
      expect(icon).toContain('aria-hidden="true"');
    }
  });

  it('keeps the mock placeholders out of the page', () => {
    expect(INDEX).not.toMatch(/data-picture-slot/);
    expect(INDEX).not.toMatch(/placeholder/i);
    expect(INDEX).not.toMatch(/\bid="hero-title"/);
  });

  it('keeps the reused, already fact-checked sentences verbatim', () => {
    const reused = [
      'Prospect Diagnosis is a web application that helps sales representatives diagnose local stores based on observations of their public pages and draft contact messages.',
      'The service is provided as free open-source software.',
      'The application never sends messages to stores.',
      'It does not collect store information automatically.',
      'Keys are saved only in your browser.',
      'It has no billing feature and does not display AI prices.',
      'You must provide your own AI keys to use the generation features.',
      'The software is available under the MIT License.',
    ];
    for (const sentence of reused) expect(INDEX).toContain(sentence);
  });
});

describe('landing page hero image (site/assets/lp-hero.webp)', () => {
  const hero = /<img\b[^>]*>/g;

  it('is the only image, served from /assets with the fixed size and loading attributes', () => {
    const images = INDEX.match(hero) ?? [];
    expect(images).toHaveLength(1);
    const tag = images[0] as string;
    expect(tag).toContain('class="lp-hero-image"');
    expect(tag).toContain(`src="${BASE}assets/lp-hero.webp"`);
    expect(tag).toContain('width="1200"');
    expect(tag).toContain('height="900"');
    expect(tag).toContain('loading="eager"');
    expect(tag).toContain('decoding="async"');
  });

  it('has a meaningful alt text of at most 125 characters, not a placeholder', () => {
    const tag = (INDEX.match(hero) ?? [])[0] ?? '';
    const alt = /alt="([^"]*)"/.exec(tag)?.[1] ?? '';
    expect(alt.length).toBeGreaterThan(0);
    expect(alt.length).toBeLessThanOrEqual(125);
    expect(alt).not.toMatch(/^(image|picture|photo|placeholder|hero)$/i);
    expect(alt).not.toMatch(/placeholder/i);
  });

  it('exists as a WebP file of 1200 x 900 pixels within the size budget', () => {
    expect(existsSync(HERO_IMAGE)).toBe(true);
    const bytes = readFileSync(HERO_IMAGE);
    expect(bytes.length).toBeLessThanOrEqual(HERO_IMAGE_BYTES_MAX);
    expect(statSync(HERO_IMAGE).size).toBe(bytes.length);
    expect(webpSize(bytes)).toEqual({ width: 1200, height: 900 });
  });
});

describe('landing page stylesheet (site/assets/site.css)', () => {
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

  it('has a rule for every landing page class used in index.html', () => {
    const classes = new Set<string>();
    for (const attr of INDEX.matchAll(/class="([^"]+)"/g)) {
      for (const name of (attr[1] as string).split(/\s+/)) {
        if (
          name.startsWith('lp-') ||
          name.startsWith('button-') ||
          name === 'button' ||
          name === 'page' ||
          name === 'footer'
        ) {
          classes.add(name);
        }
      }
    }
    for (const name of classes) expect(CSS).toContain(`.${name}`);
  });
});

describe('landing page copy and rules', () => {
  it('has no emoji and no inline style, script or form', () => {
    expect(/\p{Extended_Pictographic}/u.test(INDEX)).toBe(false);
    expect(INDEX).not.toMatch(/\sstyle=/i);
    expect(INDEX).not.toMatch(/<script/i);
    expect(INDEX).not.toMatch(/<form/i);
  });

  it('keeps the same header navigation labels as the other pages', () => {
    // Fails today: the header still labels the removed Terms of Use, Privacy Policy and Operator pages.
    const expected = ['Manual', 'AI Use'];
    expect(navLinks(INDEX, /<nav class="site-nav" aria-label="[^"]+">[\s\S]*?<\/nav>/).map((l) => l.label)).toEqual(
      expected,
    );
  });
});
