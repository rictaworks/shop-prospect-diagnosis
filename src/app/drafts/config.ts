// Limits and settings for contact message drafting (config/drafts.json, requirements 5, 10).
import rawDrafts from '../../../config/drafts.json';
import { BANNED_PHRASE_CATEGORIES, type BannedPhraseCategory } from '../../core/types';

export interface DraftsConfig {
  /** Longest message text the server accepts from the browser; a larger body is refused before any check. */
  readonly bodyInputMaxChars: number;
  /** Visible rows of the message text area. */
  readonly bodyRows: number;
  /** Most claims the server accepts from a submitted text (the Rep re-enters them for an edited or hand-written text). */
  readonly claimsInputMax: number;
  /** Path of the public stop page; the lead's token follows as ?token=. */
  readonly optOutPath: string;
  /** Category under which a workspace-added banned phrase is checked and measured. */
  readonly customPhraseCategory: BannedPhraseCategory;
}

function positiveInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`drafts_config_invalid:${path}`);
  }
  return value;
}

export function parseDraftsConfig(raw: unknown): DraftsConfig {
  const record = raw as Record<string, unknown> | null;
  const path = record?.optOutPath;
  if (typeof path !== 'string' || !/^\/[a-z0-9-]+$/.test(path)) throw new TypeError('drafts_config_invalid:optOutPath');
  const category = record?.customPhraseCategory;
  if (typeof category !== 'string' || !(BANNED_PHRASE_CATEGORIES as readonly string[]).includes(category)) {
    throw new TypeError('drafts_config_invalid:customPhraseCategory');
  }
  return {
    bodyInputMaxChars: positiveInteger(record?.bodyInputMaxChars, 'bodyInputMaxChars'),
    bodyRows: positiveInteger(record?.bodyRows, 'bodyRows'),
    claimsInputMax: positiveInteger(record?.claimsInputMax, 'claimsInputMax'),
    optOutPath: path,
    customPhraseCategory: category as BannedPhraseCategory,
  };
}

export const DRAFTS_CONFIG: DraftsConfig = parseDraftsConfig(rawDrafts);
