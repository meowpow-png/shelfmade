import { defineConfig, devices } from '@playwright/test'

const unitTests = [/tests\/unit\/.*\.spec\.ts/]

const paginationTests = [/tests\/pagination\/.*\.spec\.ts/]

const integrationTests = [/tests\/integration\/.*\.spec\.ts/]

const buildTests = [/tests\/build\/.*\.spec\.ts/]

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? [['list'], ['json', { outputFile: 'playwright-report/results.json' }]]
    : 'list',
  use: {
    trace: 'on-first-retry',
  },
  // Match the Chromium-based PDF rendering environment.
  projects: [
    {
      name: 'unit',
      testMatch: unitTests,
    },
    {
      name: 'chromium-pagination',
      testMatch: paginationTests,
      use: {
        ...devices['Desktop Chrome'],
        // The Docker image installs full Chromium rather than the headless shell.
        channel: 'chromium',
        // Allow file-based fixtures to reload their stylesheets during pagination.
        launchOptions: { args: ['--allow-file-access-from-files'] },
      },
    },
    {
      name: 'firefox-pagination',
      testMatch: paginationTests,
      use: devices['Desktop Firefox'],
    },
    {
      name: 'integration',
      testMatch: integrationTests,
      grep: /@no-browser/,
      workers: 1,
    },
    {
      name: 'chromium-integration',
      testMatch: integrationTests,
      grepInvert: /@no-browser/,
      workers: 1,
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chromium',
        launchOptions: { args: ['--allow-file-access-from-files'] },
      },
    },
    {
      name: 'firefox-integration',
      testMatch: integrationTests,
      grepInvert: /@no-browser/,
      workers: 1,
      dependencies: process.env.CI ? [] : ['chromium-integration'],
      use: devices['Desktop Firefox'],
    },
    {
      name: 'build-setup',
      testMatch: [/tests\/build\/build\.setup\.ts/],
    },
    {
      name: 'build',
      testMatch: buildTests,
      dependencies: ['build-setup'],
    },
  ],
})
