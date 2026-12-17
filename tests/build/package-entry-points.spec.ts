import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { distExists } from './dist'

const packageJson = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf-8'))

test('the main/types entry points ship at the paths package.json promises', () => {
  for (const field of ['main', 'types'] as const) {
    const distRelativePath = relative('dist', packageJson[field].replace(/^\.\//, ''))
    expect(distExists(distRelativePath)).toBe(true)
  }
})
