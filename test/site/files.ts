import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listFiles } from '../conventions/scanner';

export const ROOT = resolve(__dirname, '../..');
export const SITE_DIR = resolve(ROOT, 'site');

export const read = (relative: string): string => readFileSync(resolve(ROOT, relative), 'utf8');

/**
 * The operator identity of a development build (config/site-identity.dev.json, issue #192). The site sources hold
 * {{SITE_*}} placeholders, so a test that checks the displayed text reads the page through readSite and this identity.
 */
export const SITE_IDENTITY = JSON.parse(read('config/site-identity.dev.json')) as {
  operatorName: string;
  contactEmail: string;
  operatorUrl: string;
  sourceUrl: string;
};

const PLACEHOLDER_VALUES: Readonly<Record<string, string>> = {
  '{{SITE_OPERATOR_NAME}}': SITE_IDENTITY.operatorName,
  '{{SITE_CONTACT_EMAIL}}': SITE_IDENTITY.contactEmail,
  '{{SITE_OPERATOR_URL}}': SITE_IDENTITY.operatorUrl,
  '{{SITE_SOURCE_URL}}': SITE_IDENTITY.sourceUrl,
};

/** A site source file with the development identity in place of its placeholders, as the development build serves it. */
export const readSite = (relative: string): string =>
  read(relative).replace(/\{\{SITE_[A-Z_]+\}\}/g, (token) => PLACEHOLDER_VALUES[token] ?? token);

export function siteHtmlFiles(): string[] {
  return listFiles(SITE_DIR, ['.html']).sort();
}

export const relativeToRoot = (file: string): string => file.slice(ROOT.length + 1).replace(/\\/g, '/');

/**
 * Pages where each provider issues API keys. The app itself has no such link, so the manual
 * is the only place that names them; the tests allow exactly these two outbound key links.
 */
export const KEY_URLS: Readonly<Record<'gemini' | 'jev', string>> = {
  gemini: 'https://aistudio.google.com/apikey',
  jev: 'https://console.typesafe.ai/keys',
};
