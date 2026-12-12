import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FileSystemConfigLoader, HtmlValidate } from 'html-validate/node';
import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import settings from '../../config/settings.json';
import { KEY_URLS, SITE_DIR, read, relativeToRoot, siteHtmlFiles } from './files';

const EMOJI = /\p{Extended_Pictographic}/u;
const FILES = siteHtmlFiles();
const GITHUB = 'https://github.com/rictaworks/shop-prospect-diagnosis';
const MANUAL_PAGES = [
  'site/manual/index.html',
  'site/manual/getting-started/index.html',
  'site/manual/sales-rep/index.html',
  'site/manual/owner/index.html',
  'site/manual/ai-keys/index.html',
  'site/manual/stop-requests/index.html',
  'site/manual/faq/index.html',
];
const PAGES = [
  'site/index.html',
  'site/terms/index.html',
  'site/privacy/index.html',
  'site/operator/index.html',
  'site/ai/index.html',
  ...MANUAL_PAGES,
];
const NAV_PATHS: Record<string, string> = {
  'site/manual/index.html': '/manual/',
  'site/terms/index.html': '/terms/',
  'site/privacy/index.html': '/privacy/',
  'site/operator/index.html': '/operator/',
  'site/ai/index.html': '/ai/',
};
const NAV_RE = /<nav class="site-nav"[\s\S]*?<\/nav>/;

function providerTermsHosts(): string[] {
  const urls: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'termsUrl' || key === 'pricingUrl') && typeof child === 'string') urls.push(new URL(child).host);
      else walk(child);
    }
  };
  walk(settings);
  for (const url of Object.values(KEY_URLS)) urls.push(new URL(url).host);
  return urls;
}

function layoutConstant(name: string): string {
  const match = new RegExp(`const ${name} =\\s*'([^']+)'`).exec(read('src/app/views/layout.tsx'));
  if (match?.[1] === undefined) throw new Error(`constant ${name} not found in layout.tsx`);
  return match[1];
}

function textOf(html: string, selector: RegExp): string {
  const match = selector.exec(html);
  if (match?.[1] === undefined) throw new Error(`not found: ${String(selector)}`);
  return match[1].replace(/<[^>]+>/g, '').trim();
}

describe('static site HTML (QC01)', () => {
  it('has exactly the top page, the legal pages, the AI use page, the manual pages and the not-found page', () => {
    const names = FILES.map((file) => relativeToRoot(file)).sort();
    expect(names).toEqual([...PAGES, 'site/404.html'].sort());
  });

  it.each(FILES.map((file) => [relativeToRoot(file), file]))('%s passes html-validate', async (_name, file) => {
    const validator = new HtmlValidate(new FileSystemConfigLoader());
    const report = await validator.validateFile(file as string);
    const messages = report.results.flatMap((r) => r.messages.map((m) => `${m.line}:${m.column} ${m.ruleId} ${m.message}`));
    expect(messages).toEqual([]);
    expect(report.valid).toBe(true);
  });

  describe.each(FILES.map((file) => [relativeToRoot(file), file]))('%s content rules', (_name, file) => {
    const html = readFileSync(file as string, 'utf8');

    it('is English, UTF-8, titled and described', () => {
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('<meta charset="utf-8">');
      expect(textOf(html, /<title>([^<]*)<\/title>/).length).toBeGreaterThan(0);
      expect(/<meta name="description" content="[^"]+">/.test(html)).toBe(true);
    });

    it('uses the shared stylesheet and no script, inline style, frame or form', () => {
      expect(html).toContain('href="/assets/site.css"');
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<style/i);
      expect(html).not.toMatch(/\sstyle=/i);
      expect(html).not.toMatch(/<iframe/i);
      expect(html).not.toMatch(/<form/i);
    });

    it('has no emoji, no http:// URL and only the contact email of the project', () => {
      expect(EMOJI.test(html)).toBe(false);
      expect(html).not.toContain('http://');
      const emails = html.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
      for (const email of emails) expect(email).toBe('info@rictaworks.jp');
    });

    it('loads Font Awesome with the same URL and integrity as the app layout', () => {
      expect(html).toContain(`href="${layoutConstant('FONT_AWESOME_URL')}"`);
      expect(html).toContain(`integrity="${layoutConstant('FONT_AWESOME_INTEGRITY')}"`);
      expect(html).toContain('crossorigin="anonymous"');
    });

    it('has the shared footer strings from en.json and the source link', () => {
      const footer = /<footer class="footer">([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? '';
      const first = /<p>([\s\S]*?)<\/p>/.exec(footer)?.[1] ?? '';
      expect(first.replace(/<[^>]+>/g, '').trim()).toBe(`${en['optOut.footer.questions']} ${en['optOut.footer.email']}`);
      expect(html).toContain(`href="mailto:${en['optOut.footer.email']}"`);
      expect(footer).toContain(`href="${GITHUB}"`);
    });

    it('has the landmarks: skip link first, one header, main, footer and h1, no heading level jump', () => {
      expect(/<body>\s*<a class="skip-link" href="#main">[^<]+<\/a>/.test(html)).toBe(true);
      expect(html.match(/<header\b/g)).toHaveLength(1);
      expect(html.match(/<main id="main"/g)).toHaveLength(1);
      expect(html.match(/<footer\b/g)).toHaveLength(1);
      expect(html.match(/<h1>/g)).toHaveLength(1);
      const levels = [...html.matchAll(/<h([1-6])[ >]/g)].map((m) => Number(m[1]));
      levels.forEach((level, index) => {
        if (index > 0) expect(level - (levels[index - 1] ?? 0)).toBeLessThanOrEqual(1);
      });
      expect(/<nav class="site-nav" aria-label="[^"]+">/.test(html)).toBe(true);
    });

    it('links only to the project, the provider terms and its own pages', () => {
      const allowed = new Set(['github.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', ...providerTermsHosts()]);
      for (const match of html.matchAll(/(?:href|src)="(https:\/\/[^"]+)"/g)) {
        expect(allowed.has(new URL(match[1] as string).host)).toBe(true);
      }
      expect(html).not.toMatch(/target=/);
    });

    it('marks every external link rel="noopener noreferrer" (OWASP A05)', () => {
      const anchors = [...html.matchAll(/<a\b[^>]*href="https?:\/\/[^"]*"[^>]*>/g)].map((m) => m[0]);
      for (const anchor of anchors) expect(anchor).toContain('rel="noopener noreferrer"');
    });
  });

  describe.each(PAGES)('%s page rules', (name) => {
    const html = read(name);

    it('has a unique-looking title, description and the OGP set (QC02)', () => {
      const title = textOf(html, /<title>([^<]*)<\/title>/);
      const description = /<meta name="description" content="([^"]+)">/.exec(html)?.[1] ?? '';
      expect(description.length).toBeGreaterThanOrEqual(50);
      expect(description.length).toBeLessThanOrEqual(160);
      expect(html).toContain('<meta property="og:type" content="website">');
      expect(html).toContain(`<meta property="og:site_name" content="${en['app.name']}">`);
      expect(html).toContain(`<meta property="og:title" content="${title}">`);
      expect(html).toContain(`<meta property="og:description" content="${description}">`);
      expect(html).toContain('<meta property="og:locale" content="en_US">');
      expect(html).toContain('<meta name="twitter:card" content="summary">');
      expect(html).not.toContain('og:image');
      expect(html).not.toContain('og:url');
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain('noindex');
    });

    it('has the shared navigation with the right current page', () => {
      const nav = NAV_RE.exec(html)?.[0] ?? '';
      expect(nav).not.toBe('');
      const current = nav.match(/aria-current="[a-z]+"/g) ?? [];
      const expected = NAV_PATHS[name];
      if (MANUAL_PAGES.includes(name) && name !== 'site/manual/index.html') {
        // A manual sub-page marks the Manual section as current, not as the current page.
        expect(current).toEqual(['aria-current="true"']);
        expect(nav).toContain('<a href="/manual/" aria-current="true">');
      } else if (expected === undefined) {
        expect(current).toHaveLength(0);
      } else {
        expect(current).toEqual(['aria-current="page"']);
        expect(nav).toContain(`<a href="${expected}" aria-current="page">`);
      }
      expect(html).toContain(`<span>${en['app.name']}</span>`);
    });
  });

  it('uses the same navigation block on every page, and its labels match the app footer names', () => {
    const blocks = FILES.map((file) => (NAV_RE.exec(readFileSync(file, 'utf8'))?.[0] ?? '').replace(' aria-current="page"', '').replace(' aria-current="true"', ''));
    expect(blocks[0]).not.toBe('');
    for (const block of blocks) expect(block).toBe(blocks[0]);
    const nav = blocks[0] ?? '';
    const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(['/manual/', '/terms/', '/privacy/', '/operator/', '/ai/']);
    expect(nav).toContain(`>${en['siteLinks.terms']}</a>`);
    expect(nav).toContain(`>${en['siteLinks.privacy']}</a>`);
    expect(nav).toContain(`>${en['siteLinks.operator']}</a>`);
    for (const match of nav.matchAll(/href="([^"]+)"/g)) {
      const path = match[1] as string;
      expect(existsSync(resolve(SITE_DIR, path.slice(1), 'index.html'))).toBe(true);
    }
  });

  it('titles and descriptions are unique across the indexable pages', () => {
    const titles = PAGES.map((name) => textOf(read(name), /<title>([^<]*)<\/title>/));
    const descriptions = PAGES.map((name) => /<meta name="description" content="([^"]+)">/.exec(read(name))?.[1]);
    expect(new Set(titles).size).toBe(PAGES.length);
    expect(new Set(descriptions).size).toBe(PAGES.length);
  });

  it('has the sign-in marker on the two sign-in buttons of the top page only (build-site.mjs replaces each)', () => {
    const marker = 'href="/app-sign-in"';
    const count = (file: string): number => readFileSync(file, 'utf8').split(marker).length - 1;
    expect(count(resolve(SITE_DIR, 'index.html'))).toBe(2);
    for (const file of FILES.filter((file) => !file.endsWith('/site/index.html'))) expect(count(file)).toBe(0);
    expect(read('site/index.html').match(/<a class="button button-lg" href="\/app-sign-in">/g)).toHaveLength(2);
  });

  it('terms and privacy show a machine-readable last-updated date', () => {
    for (const name of ['site/terms/index.html', 'site/privacy/index.html']) {
      expect(read(name)).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}">/);
    }
  });

  it('robots.txt allows crawling and names no sitemap', () => {
    const robots = read('site/robots.txt');
    expect(robots).toContain('User-agent: *');
    expect(robots).not.toMatch(/^Disallow:\s*\/\s*$/m);
    expect(robots).not.toContain('Sitemap');
  });

  it('404.html reuses the app not-found texts and is not indexed', () => {
    const html = read('site/404.html');
    expect(textOf(html, /<h1>([\s\S]*?)<\/h1>/)).toBe(en['error.notFound.title']);
    expect(textOf(html, /<div class="card">[\s\S]*?<p>([\s\S]*?)<\/p>/)).toBe(en['error.notFound.body']);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toContain('og:title');
    expect(textOf(html, /<a class="button" href="\/">([\s\S]*?)<\/a>/).length).toBeGreaterThan(0);
  });

  it('site.css exists and loads nothing from other origins', () => {
    const css = readFileSync(resolve(SITE_DIR, 'assets/site.css'), 'utf8');
    expect(css.length).toBeGreaterThan(0);
    expect(css).not.toContain('@import');
    expect(css).not.toContain('url(http');
    expect(css).toContain('.skip-link');
    expect(css).toMatch(/\.skip-link:focus/);
  });
});

describe('public copy review fixes (issue 112)', () => {
  const privacy = (): string => read('site/privacy/index.html');
  const ai = (): string => read('site/ai/index.html');

  it('privacy lists every stored data category', () => {
    const html = privacy();
    for (const word of ['Workspace', 'Leads', 'Observations', 'Diagnoses', 'Contact events', 'Stop ledger', 'hash', 'Weekly reports', 'notifications', 'confidence', 'Service definition']) {
      expect(html).toContain(word);
    }
  });

  it('privacy limits the not-collected list to store data and says sender information is stored', () => {
    expect(privacy()).toMatch(/For store recipient data[^<]*do not collect[^<]*Sender information is the business/);
  });

  it('privacy scopes the cookie statements to the application and mentions Cloudflare cookies', () => {
    const html = privacy();
    expect(html).toContain('The application sets only these sign-in cookies');
    expect(html).toMatch(/Cloudflare services[^<]*may set their own cookies/);
    expect(html).not.toContain('are cleared at sign-out');
    expect(html).toMatch(/__Host-sp_oauth is set when Google sign-in starts and is cleared when sign-in finishes/);
    expect(html).toMatch(/__Host-sp_session is set when sign-in succeeds and is cleared at sign-out/);
  });

  it('privacy and ai say Gemini also receives the weekly totals', () => {
    expect(privacy()).toMatch(/Gemini receives[^<]*weekly totals/);
    expect(ai()).toMatch(/Gemini also receives the weekly totals/);
  });

  it('ai separates the no-key behavior of drafts and classification from the weekly report', () => {
    const html = ai();
    expect(html).toMatch(/drafts and reply classification[^<]*shows an error and stops/);
    expect(html).toMatch(/weekly summary[^<]*totals only/);
  });

  it('ai discloses how the site text was produced and claims no legal review', () => {
    const html = ai();
    expect(html).toMatch(/public pages was written by[^<]*fact-checked by/);
    expect(html).not.toMatch(/(has|have) been (legally )?reviewed by/i);
  });
});
