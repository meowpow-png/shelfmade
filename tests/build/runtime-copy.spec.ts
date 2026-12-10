import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { listDist } from './dist'

test('the src/runtime copy ships at dist/runtime with the same top-level entries', () => {
  const srcEntries = readdirSync(resolve(__dirname, '../../src/runtime')).sort()
  const distEntries = listDist('runtime').sort()

  expect(distEntries).toEqual(srcEntries)
})
