import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FileSystemConfigLoader, HtmlValidate } from 'html-validate/node';
import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import { SITE_DIR, read, relativeToRoot, siteHtmlFiles } from './files';

const EMOJI = /\p{Extended_Pictographic}/u;
const FILES = siteHtmlFiles();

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
  it('has the top page and the not-found page', () => {
    const names = FILES.map((file) => relativeToRoot(file));
    expect(names).toContain('site/index.html');
    expect(names).toContain('site/404.html');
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

    it('has the shared footer strings from en.json', () => {
      expect(textOf(html, /<footer class="footer">([\s\S]*?)<\/footer>/)).toBe(
        `${en['optOut.footer.questions']} ${en['optOut.footer.email']}`,
      );
      expect(html).toContain(`href="mailto:${en['optOut.footer.email']}"`);
    });
  });

  it('index.html heading is the app name', () => {
    expect(textOf(read('site/index.html'), /<h1>([\s\S]*?)<\/h1>/)).toBe(en['app.name']);
  });

  it('404.html reuses the app not-found texts and is not indexed', () => {
    const html = read('site/404.html');
    expect(textOf(html, /<h1>([\s\S]*?)<\/h1>/)).toBe(en['error.notFound.title']);
    expect(textOf(html, /<div class="card">[\s\S]*?<p>([\s\S]*?)<\/p>/)).toBe(en['error.notFound.body']);
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('site.css exists and loads nothing from other origins', () => {
    const css = readFileSync(resolve(SITE_DIR, 'assets/site.css'), 'utf8');
    expect(css.length).toBeGreaterThan(0);
    expect(css).not.toContain('@import');
    expect(css).not.toContain('url(http');
  });
});
