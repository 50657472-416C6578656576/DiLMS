import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  timeout: 90_000,
  workers: 1,
  reporter: 'line',
  use: {
    actionTimeout: 7000,
    launchOptions: process.env.V2_CHROMIUM_PATH ? { executablePath: process.env.V2_CHROMIUM_PATH } : {},
    baseURL: process.env.V2_WEB_URL ?? 'http://127.0.0.1:5174',
    browserName: 'chromium',
    viewport: { width: 1280, height: 840 },
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
