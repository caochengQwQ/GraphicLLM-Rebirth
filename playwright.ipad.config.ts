import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/ipad',
  outputDir: './test-results/tablet',
  workers: 2,
  timeout: 45000,
  expect: { timeout: 10000 },
  use: {
    ...devices['iPad Pro 11'],
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: { command: 'npm run dev', url: 'http://127.0.0.1:5173', reuseExistingServer: !process.env.CI },
});
