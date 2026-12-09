import { unlinkSync } from 'node:fs'

import { type BookSandbox, chapterPath } from '../../book-sandbox'
import { chapterDeletionPort, expect, test } from './test'
import { getOwnPageCount, getPageOffset, replaceContent } from './pagination-helpers'

function toSingleChapter(sandbox: BookSandbox) {
  unlinkSync(chapterPath(sandbox, 'field-notes', 'chapter-2.mdx'))
  unlinkSync(chapterPath(sandbox, 'field-notes', 'chapter-3.mdx'))
}

test.use({
  editorServerOptions: { portBase: chapterDeletionPort(), prepareSandbox: toSingleChapter },
})

test('a single-chapter book paginates with offset 0 and survives edits, reload, and a second chapter', async ({
  chapter,
  openBook,
  page,
  selectChapter,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await openBook('field-notes')
  await selectChapter('Chapter One')
  await expect.poll(() => getPageOffset(page)).toBe(0)

  // propagateAllOffsets' loop must not error when there's no "next" chapter to shift
  await replaceContent(page, '# The Harbour at Dawn\n\nStill the only chapter.')
  await expect.poll(() => getPageOffset(page)).toBe(0)
  expect(pageErrors).toEqual([])

  // Reload: cold-load path with a single chapter must not crash either
  await openBook('field-notes')
  await selectChapter('Chapter One')
  await expect.poll(() => getPageOffset(page)).toBe(0)
  expect(pageErrors).toEqual([])

  // Add a second chapter: the first's numbering must stay untouched
  await page.getByRole('button', { name: 'Add chapter' }).click()
  await page.locator('.chapter-nav-rename').press('Enter')
  await expect(chapter('Untitled chapter')).toBeVisible()

  await selectChapter('Chapter One')
  await expect.poll(() => getPageOffset(page)).toBe(0)
  const countOne = await getOwnPageCount(page)

  await selectChapter('Untitled chapter')
  await expect.poll(() => getPageOffset(page)).toBe(countOne)
  expect(pageErrors).toEqual([])
})
