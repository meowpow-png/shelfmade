import { readFileSync } from 'node:fs'

import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'

test.use({ editorServerOptions: { portBase: 10499 } })

test('typing then deleting blank lines at the top of a chapter saves back to the original content', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
  typeInContent,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Two')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  const original = readFileSync(chapterFile, 'utf-8')

  await typeInContent(page, '\n\n\n')

  // Let the first autosave (with the extra blank lines) land and round-trip through HMR
  await expect.poll(() => readFileSync(chapterFile, 'utf-8')).not.toBe(original)

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Delete')

  await expect.poll(() => readFileSync(chapterFile, 'utf-8')).toBe(original)
})
