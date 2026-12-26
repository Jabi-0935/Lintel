import { defineConfig, devices } from '@playwright/test';

const API_HOST = process.env.E2E_API_HOST ?? '127.0.0.1';
const API_PORT = process.env.E2E_API_PORT ?? '8001';
const WEB_HOST = process.env.E2E_WEB_HOST ?? '127.0.0.1';
const WEB_PORT = process.env.E2E_WEB_PORT ?? '4173';

const BASE_URL = `http://${WEB_HOST}:${WEB_PORT}`;
const API_HEALTH_URL = `http://${API_HOST}:${API_PORT}/api/v1/health`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './e2e/global-setup.ts',

  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 12_000,
    navigationTimeout: 20_000,
  },

  projects: [
    {
      name: 'chromium-desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'chromium-mobile',
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 800 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'webkit-desktop',
      use: {
        ...devices['Desktop Safari'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'webkit-mobile',
      use: {
        ...devices['iPhone 12'],
      },
    },
  ],

  webServer: [
    {
      command: 'node e2e/run-backend.mjs',
      url: API_HEALTH_URL,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'node e2e/run-web.mjs',
      url: BASE_URL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
