import { resolve } from 'node:path'
import { type UserConfig } from 'vite'

import { expect, test } from '@playwright/test'

import { distExists, readDist } from './dist'

interface ManifestEntry {
  file: string
  name?: string
  isEntry?: boolean
}

// Path built at runtime, not a string literal, so tsc doesn't try to statically resolve the .mts module
const CHROME_CONFIG_PATH = resolve(__dirname, '../../vite.config.chrome.mts')

test('the chrome bundle manifest ships one built file per configured entry', async () => {
  const { default: chromeConfig } = (await import(CHROME_CONFIG_PATH)) as {
    default: UserConfig
  }
  const configuredEntryNames = Object.keys(
    chromeConfig.build!.rollupOptions!.input as Record<string, string>,
  ).sort()

  const manifest = JSON.parse(readDist('client/.vite/manifest.json')) as Record<
    string,
    ManifestEntry
  >

  const entries = Object.values(manifest).filter((entry) => entry.isEntry)
  const entryNames = entries.map((entry) => entry.name).sort()

  expect(entryNames).toEqual(configuredEntryNames)

  for (const entry of entries) {
    expect(distExists('client', entry.file)).toBe(true)
  }
})
