import { readFileSync, writeFileSync } from 'node:fs'

import { chapterPath } from '../../book-sandbox'
import { expect, test } from './test'
import { chapterRepaginationCount, displayFrameText, getPageOffset } from './pagination-helpers'

const LONG_PADDING = Array(120).fill('A padding sentence added to force extra pages. ').join('')

test('switching to a non-selected chapter edited on disk surfaces the banner, then shows the edit after loading it', async ({
  chapter,
  openBook,
  page,
  selectChapter,
  sandbox,
}) => {
  await openBook('field-notes')

  // Warms Chapter Three's cache entry before it's edited out from under it
  await selectChapter('Chapter Three')
  await selectChapter('Chapter One')

  const repaginationsBefore = await chapterRepaginationCount(page, 'chapter-3')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-3.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace("The Lighthouse Keeper's Garden", 'A New Heading'))

  await selectChapter('Chapter Three')

  // Edited while hidden, so reselecting it must surface a banner rather than silently loading the new content
  const selectedChapter = chapter('Chapter Three')
  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()
  expect(await displayFrameText(page)).not.toContain('A New Heading')

  await selectedChapter.getByRole('button', { name: 'Load external changes' }).click()

  // Waits for the actual cache write rather than polling display text for the chain to finish
  await expect
    .poll(() => chapterRepaginationCount(page, 'chapter-3'))
    .toBeGreaterThan(repaginationsBefore)
  await expect.poll(() => displayFrameText(page)).toContain('A New Heading')
})

test('an on-disk edit to a non-selected chapter still cascades its new page count to a later chapter', async ({
  openBook,
  page,
  selectChapter,
  sandbox,
}) => {
  await openBook('field-notes')

  // Warms every chapter's cache entry, including Chapter Three's offset ahead of the edit
  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  const originalOffset = await getPageOffset(page)

  await selectChapter('Chapter One')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, `${original}\n${LONG_PADDING}`)

  await selectChapter('Chapter Three')
  await expect.poll(() => getPageOffset(page)).toBeGreaterThan(originalOffset)
})
