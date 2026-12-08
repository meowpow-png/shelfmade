import { EDITOR_SAVE_DEBOUNCE_MS, PREVIEW_REMOUNT_DEBOUNCE_MS } from '../../src/cli/vite-server'
import { expect, test } from './test'

test('typing in a chapter does not leave a dangling empty split section behind', async ({
  chapter,
  openBook,
  page,
  selectChapter,
  typeInContent,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await openBook('field-notes')
  await selectChapter('Chapter One')
  await typeInContent(chapter('Chapter One'), 'A marker paragraph added by the test.\n\n')

  await page.waitForTimeout(EDITOR_SAVE_DEBOUNCE_MS + PREVIEW_REMOUNT_DEBOUNCE_MS)

  expect(pageErrors).toEqual([])
})
