import { expect, test } from './test'
import { displayFrameText } from './pagination-helpers'

test('switching back to a chapter edited before another chapter was edited still shows its preview', async ({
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
  await typeInContent(chapter('Chapter One'), 'TEST-CH1 ')
  await expect.poll(() => displayFrameText(page)).toMatch(/TEST-CH1/)

  await selectChapter('Chapter Two')
  await typeInContent(chapter('Chapter Two'), 'TEST-CH2 ')
  await expect.poll(() => displayFrameText(page)).toMatch(/TEST-CH2/)

  await selectChapter('Chapter One')
  await expect.poll(() => displayFrameText(page)).toMatch(/TEST-CH1/)
  expect(pageErrors).toEqual([])
})
