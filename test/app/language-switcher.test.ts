import { describe, expect, it } from 'vitest';
import en from '../../src/app/i18n/en.json';
import ja from '../../src/app/i18n/ja.json';
import { createTranslator } from '../../src/app/i18n';
import { Layout } from '../../src/app/views/layout';
import { OptOutPage } from '../../src/app/views/opt-out';

const t = createTranslator(en);

async function renderLayout(props: {
  locale: 'en' | 'ja';
  languages?: readonly ('en' | 'ja')[];
  currentPath?: string;
}) {
  const node = Layout({
    title: 'Test',
    t,
    user: null,
    locale: props.locale,
    languages: props.languages,
    currentPath: props.currentPath,
  });
  if (node === null || node === undefined) throw new Error('LAYOUT_EMPTY');
  return String(await node.toString());
}

describe('Stop-contact page: document language', () => {
  it('sets the html lang attribute to the page locale', () => {
    const html = String(
      OptOutPage({
        t,
        locale: 'ja',
        done: true,
        siteBaseUrl: 'https://site.example.test',
        contactEmail: 'contact@example.com',
      }),
    );
    expect(html).toContain('<html lang="ja">');
  });
});

describe('Layout: document language', () => {
  it('sets the html lang attribute to the page locale', async () => {
    expect(await renderLayout({ locale: 'en' })).toContain('<html lang="en">');
    expect(await renderLayout({ locale: 'ja' })).toContain('<html lang="ja">');
  });
});

describe('Layout: language switcher', () => {
  it('is hidden while only one language is available', async () => {
    const html = await renderLayout({ locale: 'en', languages: ['en'] });
    expect(html).not.toContain('action="/language"');
  });

  it('offers each available language as a button that posts to /language', async () => {
    const html = await renderLayout({ locale: 'en', languages: ['en', 'ja'], currentPath: '/leads' });
    expect(html).toContain('action="/language"');
    expect(html).toContain('name="lang" value="en"');
    expect(html).toContain('name="lang" value="ja"');
    expect(html).toContain('English');
    expect(html).toContain('日本語');
    expect(html).toContain('name="next" value="/leads"');
  });

  it('marks the current language', async () => {
    const html = await renderLayout({ locale: 'ja', languages: ['en', 'ja'] });
    expect(html).toMatch(/value="ja"[^>]*aria-current="true"/);
    expect(html).not.toMatch(/value="en"[^>]*aria-current="true"/);
  });

  it('returns to the home page from error pages that pass no path', async () => {
    const html = await renderLayout({ locale: 'en', languages: ['en', 'ja'] });
    expect(html).toContain('name="next" value="/"');
  });

  // Issue #180: the heading is wording written by Gemini and checked by GPT, not by Claude.
  it('titles the switcher with the heading written by Gemini (issue #180)', async () => {
    const html = await renderLayout({ locale: 'en', languages: ['en', 'ja'] });
    expect(en['language.label']).toBe('SELECT LANGUAGE');
    expect(html).toContain('SELECT LANGUAGE');
    expect(ja['language.label']).toBe('言語を選択');
  });
});
