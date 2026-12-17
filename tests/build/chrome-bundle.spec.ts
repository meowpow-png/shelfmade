import { resolve } from 'node:path'
import { transformSync } from 'esbuild'
import { type UserConfig } from 'vite'

import { expect, test } from '@playwright/test'

import { distExists, distFileSize, listDistFilesRecursive, readDist } from './dist'

interface ManifestEntry {
  file: string
  name?: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  src?: string
  dynamicImports?: string[]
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

test('book-page dynamically imports the editor chunk, and the chunk ships', async () => {
  const manifest = JSON.parse(readDist('client/.vite/manifest.json')) as Record<
    string,
    ManifestEntry
  >

  const bookPage = Object.values(manifest).find((entry) => entry.name === 'book-page')
  const [editorKey, editorEntry] = Object.entries(manifest).find(
    ([, entry]) => entry.name === 'editor',
  )!

  expect(bookPage?.dynamicImports).toContain(editorKey)
  expect(distExists('client', editorEntry.file)).toBe(true)
})

test("book-page's own chunk excludes CodeMirror; the deferred editor chunk carries it", async () => {
  const manifest = JSON.parse(readDist('client/.vite/manifest.json')) as Record<
    string,
    ManifestEntry
  >

  const bookPage = Object.values(manifest).find((entry) => entry.name === 'book-page')!
  const editorEntry = Object.values(manifest).find((entry) => entry.name === 'editor')!

  const bookPageSource = readDist('client', bookPage.file)
  const editorSource = readDist('client', editorEntry.file)

  expect(bookPageSource).not.toContain('EditorView')
  expect(bookPageSource).not.toContain('EditorState')
  expect(editorSource).toContain('EditorView')
  expect(editorSource).toContain('EditorState')
})

test('the chrome build emits no CSS files; chrome CSS stays out of scope', async () => {
  const cssFiles = listDistFilesRecursive('client').filter((file) => file.endsWith('.css'))
  expect(cssFiles).toEqual([])
})

test('no chunk balloons past a sane ceiling', async () => {
  const manifest = JSON.parse(readDist('client/.vite/manifest.json')) as Record<
    string,
    ManifestEntry
  >

  // Generous above real chunk sizes, tight enough to catch bundling vite/esbuild itself
  const CEILING_BYTES = 2 * 1024 * 1024

  for (const entry of Object.values(manifest)) {
    expect(
      distFileSize('client', entry.file),
      `${entry.file} exceeds ${CEILING_BYTES} bytes`,
    ).toBeLessThan(CEILING_BYTES)
  }
})

test('every manifest chunk is syntactically valid JS', async () => {
  const manifest = JSON.parse(readDist('client/.vite/manifest.json')) as Record<
    string,
    ManifestEntry
  >

  for (const entry of Object.values(manifest)) {
    const source = readDist('client', entry.file)
    // Avoids new Function(), which rejects valid ESM import/export syntax
    expect(
      () => transformSync(source, { loader: 'js' }),
      `${entry.file} failed to parse`,
    ).not.toThrow()
  }
})
