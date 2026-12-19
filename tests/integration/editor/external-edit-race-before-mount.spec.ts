import { readFileSync, writeFileSync } from 'node:fs'

import { chapterPath } from '../../book-sandbox'
import { expect, test } from './test'

// First openBook warms the server, so the second mounts Editor fast enough to race the edit below
test(
  'an external edit written right after a warm reopen still raises the conflict banner',
  { tag: '@no-browser' },
  async ({ chapter, openBook, sandbox }) => {
    await openBook('field-notes')
    await expect(chapter('Chapter One')).toBeVisible()

    await openBook('field-notes')

    const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
    const original = readFileSync(chapterFile, 'utf-8')
    writeFileSync(chapterFile, original.replace('The Harbour at Dawn', 'A Different Title'))

    await expect(chapter('Chapter One').locator('.editor-conflict-banner')).toBeVisible()
  },
)
