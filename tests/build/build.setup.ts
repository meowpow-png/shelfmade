import { execSync } from 'node:child_process'

import { test } from '@playwright/test'

test('build dist/ for the build-test project', () => {
  execSync('npm run build', { cwd: process.cwd(), stdio: 'inherit' })
})
