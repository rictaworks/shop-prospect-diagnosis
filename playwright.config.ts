import { defineConfig } from '@playwright/test';

// User-test specs run against a local dev server started separately with
// `APP_ENV=development npx wrangler dev`. Browsers are not installed by this config.
export default defineConfig({
  testDir: 'test',
  testMatch: 'pr-*/**/*.spec.ts',
  use: {
    baseURL: 'http://localhost:8787',
  },
});
