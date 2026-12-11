import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listFiles } from '../conventions/scanner';

export const ROOT = resolve(__dirname, '../..');
export const SITE_DIR = resolve(ROOT, 'site');

export const read = (relative: string): string => readFileSync(resolve(ROOT, relative), 'utf8');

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
