// Browser localStorage names for the personal AI keys (requirements 11.3). Shared with the other screens
// that read them. Only names are exported here: the values exist only in the user's browser.
import { GEMINI_MODEL_NAME_PATTERN } from './gemini-model-name';

export const BYOK_STORAGE_KEYS = {
  geminiKey: 'spd.byok.gemini.key',
  geminiModel: 'spd.byok.gemini.model',
  jevKey: 'spd.byok.jev.key',
} as const;

// Checks a Gemini model name against the rule in src/app/byok/gemini-model-name.ts.
// An empty name is not valid here; callers decide whether it is optional.
export function isValidGeminiModelName(name: string): boolean {
  return GEMINI_MODEL_NAME_PATTERN.test(name);
}
