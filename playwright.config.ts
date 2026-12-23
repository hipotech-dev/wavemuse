import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  use: {
    ...devices['iPhone 13'],
    // Chromium with an iPhone-sized viewport. This is NOT a substitute for testing on iOS.
    browserName: 'chromium',
    baseURL: 'http://localhost:4173',
    userAgent: devices['Pixel 7'].userAgent,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
    screenshot: 'only-on-failure',
  },
  webServer: { command: 'npm run build && npm run preview -- --port 4173 --strictPort', port: 4173, reuseExistingServer: false },
});
