import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const CLIENT_DIR = resolve(__dirname, '../../src/client')

function linkedStylesheets(htmlPath: string): string[] {
  const html = readFileSync(htmlPath, 'utf-8')
  return [...html.matchAll(/shelfmade\/([\w-]+\.css)"/g)].map((match) => match[1]!)
}

function importedStylesheets(tsxPath: string): string[] {
  const source = readFileSync(tsxPath, 'utf-8')
  return [...source.matchAll(/@\/runtime\/([\w-]+\.css)'/g)].map((match) => match[1]!)
}

test('book.html links the same runtime stylesheets, in the same order, as book-page.tsx imports', () => {
  expect(linkedStylesheets(resolve(CLIENT_DIR, 'book.html'))).toEqual(
    importedStylesheets(resolve(CLIENT_DIR, 'book-page.tsx')),
  )
})

test('index.html links the same runtime stylesheets, in the same order, as index-page.tsx imports', () => {
  expect(linkedStylesheets(resolve(CLIENT_DIR, 'index.html'))).toEqual(
    importedStylesheets(resolve(CLIENT_DIR, 'index-page.tsx')),
  )
})
