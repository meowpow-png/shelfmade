import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, test } from './test'

const MANIFEST_PATH = resolve(__dirname, '../../../dist/client/.vite/manifest.json')

test('serve HTML pages are never cached', async ({ request, serveBaseURL }) => {
  const index = await request.get(serveBaseURL)
  expect(index.headers()['cache-control']).toBe('no-store')

  const bookPage = await request.get(`${serveBaseURL}/field-notes.html`)
  expect(bookPage.headers()['cache-control']).toBe('no-store')
})

test('serve chrome runtime assets are cacheable', async ({ request, serveBaseURL }) => {
  const tokensCss = await request.get(`${serveBaseURL}/shelfmade/tokens.css`)
  expect(tokensCss.headers()['cache-control']).toBe('public, max-age=3600')
})

test('serve pre-built chrome chunks are immutable', async ({ request, serveBaseURL }) => {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as Record<
    string,
    { file: string }
  >
  const { file } = manifest['src/client/index-page.tsx']!

  const chunk = await request.get(`${serveBaseURL}/${file}`)
  expect(chunk.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
})
