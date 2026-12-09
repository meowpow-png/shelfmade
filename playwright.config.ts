import { defineConfig, devices } from '@playwright/test'

const unitTests = [
  /tests\/books\/book-chapter-override\.spec\.ts/,
  /tests\/books\/book-component-css\.spec\.ts/,
  /tests\/books\/book-create-dir\.spec\.ts/,
  /tests\/books\/book-data-backfill\.spec\.ts/,
  /tests\/books\/book-data-resolution\.spec\.ts/,
  /tests\/books\/book-init-title\.spec\.ts/,
  /tests\/books\/book-integration-lock\.spec\.ts/,
  /tests\/books\/book-mdx-cache\.spec\.ts/,
  /tests\/books\/book-order-backfill\.spec\.ts/,
  /tests\/books\/book-slugify\.spec\.ts/,
  /tests\/books\/book-title\.spec\.ts/,
  /tests\/books\/build-runtime-assets\.spec\.ts/,
  /tests\/books\/write-existing-file\.spec\.ts/,
  /tests\/books-frontmatter-blank-lines\.spec\.ts/,
  /tests\/render-document-raf-override\.spec\.ts/,
]

const paginationTests = [/tests\/pagination\/.*\.spec\.ts/]

const integrationTests = [
  /tests\/books\/book-order-reorder\.spec\.ts/,
  /tests\/books\/book-order-concurrent-write\.spec\.ts/,
  /tests\/books\/book-chapter-create\.spec\.ts/,
  /tests\/books\/book-chapter-delete\.spec\.ts/,
  /tests\/books\/book-chapter-rename\.spec\.ts/,
  /tests\/books\/book-chapter-preview\.spec\.ts/,
  /tests\/books\/book-component-css-dev\.spec\.ts/,
  /tests\/books\/book-create\.spec\.ts/,
  /tests\/books\/book-delete\.spec\.ts/,
  /tests\/books\/book-empty-state\.spec\.ts/,
  /tests\/books\/book-rename\.spec\.ts/,
  /tests\/editor\/.*\.spec\.ts/,
]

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
      name: 'chromium-integration',
      testMatch: integrationTests,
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
      workers: 1,
      use: devices['Desktop Firefox'],
    },
  ],
})
