import { expect, test } from './test'
import { displayFrameText, replaceContent } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: 10399 } })

test('switching chapters before the preview debounce fires still shows the edit on reselect', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter One')
  await selectChapter('Chapter Two')
  await selectChapter('Chapter One')

  // Blocks the save so on-disk-edit invalidation can't mask whether the preview flush worked
  await page.route('**/chapters/chapter-1', (route) => route.abort())

  // Freezes the preview debounce so the switch below deterministically lands before it fires
  await page.clock.install()
  await page.clock.pauseAt(Date.now())

  await replaceContent(page, 'RAPID SWITCH MARKER TEXT')
  await selectChapter('Chapter Two')
  await page.clock.resume()

  await selectChapter('Chapter One')
  await expect.poll(() => displayFrameText(page)).toContain('RAPID SWITCH MARKER TEXT')
})
