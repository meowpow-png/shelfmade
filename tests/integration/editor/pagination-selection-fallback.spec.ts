import { unlinkSync } from 'node:fs'

import { chapterPath } from '../../book-sandbox'
import { chapterDeletionPort, expect, test } from './test'
import { displayFrameText, getPageOffset } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: chapterDeletionPort() } })

test('deleting the open chapter falls back the preview to the new first chapter, not a blank/stale one', async ({
  chapter,
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await openBook('field-notes')
  // Chapter Two: neither the default selection nor the post-delete chapters[0] fallback target
  await selectChapter('Chapter Two')
  await expect.poll(() => displayFrameText(page)).toMatch(/weather and the town/i)

  unlinkSync(chapterPath(sandbox, 'field-notes', 'chapter-2.mdx'))

  await expect(page.locator('.chapter-nav-item')).toHaveText(['Chapter One', 'Chapter Three'])
  await expect(chapter('Chapter One')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Chapter One', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  )

  // The preview must follow the fallback too, not just the editor pane's selection state
  await expect.poll(() => displayFrameText(page)).toMatch(/the harbour at dawn/i)
  await expect.poll(() => getPageOffset(page)).toBe(0)
  expect(pageErrors).toEqual([])
})
