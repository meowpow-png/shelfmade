import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

import { renderIndex } from '@/engine/document'
import { CHROME_CSS_FILES } from '@/server/watch'

const CLIENT_DIR = resolve(__dirname, '../../src/client')

// Independent of watch.ts's/document.ts's own extraction, so a regex/format regression there shows up here too
function linkedStylesheets(html: string): string[] {
  return [...html.matchAll(/<link[^>]+href="shelfmade\/([\w-]+\.css)"/g)].map((match) => match[1]!)
}

function linkedStylesheetsInFile(htmlPath: string): string[] {
  return linkedStylesheets(readFileSync(htmlPath, 'utf-8'))
}

test('CHROME_CSS_FILES is derived from book.html/index.html, not hardcoded or empty', () => {
  const expected = new Set([
    ...linkedStylesheetsInFile(resolve(CLIENT_DIR, 'book.html')),
    ...linkedStylesheetsInFile(resolve(CLIENT_DIR, 'index.html')),
  ])

  expect(expected.size).toBeGreaterThan(0)
  expect(CHROME_CSS_FILES).toEqual(expected)
})

test('renderIndex links the same chrome CSS files as index.html, not a hardcoded copy', () => {
  const expected = linkedStylesheetsInFile(resolve(CLIENT_DIR, 'index.html'))

  expect(expected.length).toBeGreaterThan(0)
  expect(linkedStylesheets(renderIndex('<body-probe>'))).toEqual(expected)
})
