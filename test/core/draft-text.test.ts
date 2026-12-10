import { describe, expect, it } from 'vitest';
import rawRules from '../../config/rules.json';
import { loadRules } from '../../src/core/config';
import {
  editRatio,
  ensureFixedElements,
  fixedAddresseeBody,
  manualSkeleton,
  optOutUrlFor,
  verifiedOptOutUrl,
} from '../../src/core/draft-text';

const RULES = loadRules(rawRules);
const SENDER = { businessName: 'Sample Sender Co.', addressOrSourceUrl: 'https://sender.example.com', contactUrl: 'https://sender.example.com/contact' };
const ADDRESSEE = 'Aoba Hair ご担当者様';

describe('editRatio (requirements 5.4)', () => {
  it('is 0 for equal text and 1 for completely different text of the same length', () => {
    expect(editRatio('abc', 'abc')).toBe(0);
    expect(editRatio('abc', 'xyz')).toBe(1);
  });

  it('is the character-level distance over the longer text', () => {
    expect(editRatio('abcd', 'abxd')).toBe(0.25);
    expect(editRatio('abcd', 'abcdefgh')).toBe(0.5);
  });

  it('counts code points, so a surrogate pair is one character', () => {
    expect(editRatio('a\u{1F600}b', 'a\u{1F601}b')).toBeCloseTo(1 / 3);
  });

  it('is 0 for two empty texts', () => {
    expect(editRatio('', '')).toBe(0);
  });
});

describe('fixedAddresseeBody (5.1: the addressee line cannot be edited)', () => {
  it('replaces whatever the first line holds with the fixed addressee', () => {
    expect(fixedAddresseeBody('Changed line\nbody', ADDRESSEE)).toBe(`${ADDRESSEE}\nbody`);
  });

  it('normalises CRLF and keeps the rest unchanged', () => {
    expect(fixedAddresseeBody(`${ADDRESSEE}\r\n\r\nline`, ADDRESSEE)).toBe(`${ADDRESSEE}\n\nline`);
  });

  it('adds the addressee line when the text is empty or one line', () => {
    expect(fixedAddresseeBody('', ADDRESSEE)).toBe(`${ADDRESSEE}\n`);
    expect(fixedAddresseeBody('only one line', ADDRESSEE)).toBe(`${ADDRESSEE}\n`);
  });
});

describe('opt-out URL helpers (10)', () => {
  const token = 'A'.repeat(22);

  it('builds the URL from the base, the path and the token', () => {
    expect(optOutUrlFor('https://app.example.jp', '/opt-out', token)).toBe(`https://app.example.jp/opt-out?token=${token}`);
  });

  it('accepts a URL in the text only when its token hash matches', async () => {
    const hash = async (value: string) => (value === token ? 'h1' : 'other');
    const body = `${ADDRESSEE}\nhttps://app.example.jp/opt-out?token=${token}\nend`;
    expect(await verifiedOptOutUrl(body, 'https://app.example.jp', '/opt-out', RULES, 'h1', hash)).toBe(
      `https://app.example.jp/opt-out?token=${token}`,
    );
    expect(await verifiedOptOutUrl(body, 'https://app.example.jp', '/opt-out', RULES, 'h2', hash)).toBeNull();
    expect(await verifiedOptOutUrl('no url', 'https://app.example.jp', '/opt-out', RULES, 'h1', hash)).toBeNull();
  });
});

describe('fixed elements', () => {
  const url = 'https://app.example.jp/opt-out?token=abc';

  it('appends only the missing opt-out URL for a form message', () => {
    const text = ensureFixedElements(`${ADDRESSEE}\nhello`, 'contact_form', SENDER, url);
    expect(text).toBe(`${ADDRESSEE}\nhello\n\n${url}`);
  });

  it('appends the sender block for an email, and nothing that is present already', () => {
    const text = ensureFixedElements(`${ADDRESSEE}\nhello ${url}`, 'email', SENDER, url);
    expect(text).toContain(SENDER.businessName);
    expect(text).toContain(SENDER.addressOrSourceUrl);
    expect(text).toContain(SENDER.contactUrl);
    expect(text.split(url)).toHaveLength(2);
  });

  it('builds a manual skeleton that holds the fixed elements and no prose', () => {
    const skeleton = manualSkeleton(ADDRESSEE, 'email', SENDER, url);
    expect(skeleton.startsWith(`${ADDRESSEE}\n`)).toBe(true);
    expect(skeleton).toContain(url);
    expect(skeleton).toContain(SENDER.contactUrl);
  });
});
