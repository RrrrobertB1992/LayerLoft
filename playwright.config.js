// Browser tests (issue #62). `npm run test:e2e` starts LayerLoft with an empty,
// temporary data folder on a test port and clicks through the main pages in a
// headless Chromium. See tests/e2e/README.md.
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.E2E_PORT || 3123);
const CI = !!process.env.CI;

module.exports = defineConfig({
  testDir: 'tests/e2e',
  // One LayerLoft and one database for every test, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 15000 },
  outputDir: 'test-results',
  reporter: CI ? [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    acceptDownloads: true,
    launchOptions: {
      // WebGL with no graphics card, for the 3D viewer and card pictures.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
    }
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.js/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'app',
      testMatch: /\.spec\.js$/,
      testIgnore: /(restore|reset)\.spec\.js/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: 'tests/e2e/.auth/admin.json' }
    },
    {
      // Restoring a backup changes the whole database, so it runs last.
      name: 'restore',
      testMatch: /restore\.spec\.js/,
      dependencies: ['app'],
      use: { ...devices['Desktop Chrome'], storageState: 'tests/e2e/.auth/admin.json' }
    },
    {
      // Resetting LayerLoft to stock removes everything but the Owner, so it runs after the restore.
      name: 'reset',
      testMatch: /reset\.spec\.js/,
      dependencies: ['restore'],
      use: { ...devices['Desktop Chrome'], storageState: 'tests/e2e/.auth/admin.json' }
    },
    // Screenshots of every page at phone, tablet and computer sizes (issue #64).
    // Only with `npm run screenshots`, which sets SCREENSHOTS; never with the tests.
    ...(process.env.SCREENSHOTS ? [{
      name: 'screenshots',
      testMatch: /\.shots\.js$/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: 'tests/e2e/.auth/admin.json' }
    }] : [])
  ],
  webServer: {
    command: 'node tests/e2e/support/server.js',
    url: `http://127.0.0.1:${PORT}/healthz`,
    // Never test against a LayerLoft that is already running: it has real data.
    reuseExistingServer: false,
    timeout: 60000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { E2E_PORT: String(PORT) }
  }
});
