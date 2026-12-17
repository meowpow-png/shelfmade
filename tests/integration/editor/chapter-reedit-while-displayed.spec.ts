import { expect, test } from './test'
import { displayFrameText } from './pagination-helpers'

test('re-editing the currently displayed chapter does not blank or error the preview', async ({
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

  await typeInContent(chapter('Chapter One'), 'FIRST-EDIT ')
  await expect.poll(() => displayFrameText(page)).toMatch(/FIRST-EDIT/)

  await typeInContent(chapter('Chapter One'), 'SECOND-EDIT ')
  await expect.poll(() => displayFrameText(page)).toMatch(/SECOND-EDIT/)
  await expect.poll(() => displayFrameText(page)).toMatch(/FIRST-EDIT/)

  expect(pageErrors).toEqual([])
})
