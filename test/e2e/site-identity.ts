import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The development operator identity that the end-to-end site build uses (issue #192, config/site-identity.dev.json).
// Read as text: Playwright loads the specs as ES modules, which need an import attribute to import a JSON file.
export const identity = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../config/site-identity.dev.json', import.meta.url)), 'utf8'),
) as { operatorName: string; contactEmail: string; operatorUrl: string; sourceUrl: string };
