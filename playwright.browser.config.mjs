import { defineConfig } from 'playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  use: {
    browserName: 'chromium',
    // The tests fulfil the page and every script through Playwright routes.
    baseURL: 'http://localhost:41739',
    viewport: { width: 1280, height: 800 },
  },
});
