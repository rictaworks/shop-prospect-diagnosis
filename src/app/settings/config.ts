import settingsJson from '../../../config/settings.json';
import geminiJson from '../../../config/gemini.json';

// Limits and links for the Settings screen (config/settings.json, CLAUDE.md 3).
export const SETTINGS_CONFIG = settingsJson;

// The Gemini model-name pattern is owned by config/gemini.json; the browser script checks the same pattern.
export const GEMINI_MODEL_PATTERN: string = geminiJson.modelNamePattern;
