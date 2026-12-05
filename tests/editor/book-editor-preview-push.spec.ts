import { readFileSync } from 'node:fs'
import { type Page } from '@playwright/test'

import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'

test.use({ editorServerOptions: { portBase: 9399 } })

function displayFrameText(page: Page): Promise<string> {
  const frame = page.frames().find((candidate) => candidate.url().includes('-display-frame'))!
  return frame.locator('body').innerText()
}

test('typing in the editor updates the displayed preview', async ({ openBook, page }) => {
  await openBook('field-notes')

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('PreviewPushMarkerOne ')

  await expect.poll(() => displayFrameText(page)).toContain('PreviewPushMarkerOne')
})

test('a failed save does not block the preview from updating', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Two')

  await page.route('**/books/field-notes/chapters/chapter-2', async (route) => {
    if (route.request().method() === 'PUT') {
      await route.fulfill({ status: 500 })
      return
    }
    await route.continue()
  })

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('PreviewPushMarkerTwo ')

  await expect.poll(() => displayFrameText(page)).toContain('PreviewPushMarkerTwo')
  expect(readFileSync(chapterPath(sandbox, 'field-notes', 'chapter-2.mdx'), 'utf-8')).not.toContain(
    'PreviewPushMarkerTwo',
  )
})

test('a failed preview push does not block the save, and the editor keeps working', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Three')

  await page.route('**/books/field-notes/chapters/chapter-3/preview', async (route) => {
    await route.fulfill({ status: 500 })
  })

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('PreviewPushMarkerThree ')

  await expect
    .poll(() => readFileSync(chapterPath(sandbox, 'field-notes', 'chapter-3.mdx'), 'utf-8'))
    .toContain('PreviewPushMarkerThree')

  await selectChapter('Chapter One')
  await expect(page.locator('.editor-chapter')).toBeVisible()
})
