import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

import { distExists } from './dist'

test('PACKAGE_ROOT resolves to the real package root after a build', async () => {
  expect(distExists('package-root.js')).toBe(true)

  const { PACKAGE_ROOT } = await import(resolve(__dirname, '../../dist/package-root.js'))

  expect(existsSync(join(PACKAGE_ROOT, 'package.json'))).toBe(true)
})
