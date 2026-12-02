import { readFileSync } from 'node:fs'

import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'

test.use({ editorServerOptions: { portBase: 8899 } })

test('the Books breadcrumb link navigates back to the books index', async ({ openBook, page }) => {
  await openBook('field-notes')

  await page.locator('a.topbar-crumb').click()

  await expect(page.locator('#books-root')).toBeVisible()
})

test('clicking the Books breadcrumb flushes a pending save before navigating away', async ({
  chapter,
  openBook,
  page,
  sandbox,
  typeInContent,
}) => {
  await openBook('field-notes')

  // Chapter One is selected by default
  await typeInContent(chapter('Chapter One'), 'Flushed before leaving the editor.')
  // Clicking immediately, before the 200ms autosave debounce can fire on its own
  await page.locator('a.topbar-crumb').click()

  await expect(page.locator('#books-root')).toBeVisible()

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  expect(readFileSync(chapterFile, 'utf-8')).toContain('Flushed before leaving the editor.')
})
