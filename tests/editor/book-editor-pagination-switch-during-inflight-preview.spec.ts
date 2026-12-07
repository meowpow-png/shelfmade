import { readFileSync } from 'node:fs'

import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'
import { displayFrameText, replaceContent } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: 10299 } })

test('switching chapters while an edit preview push is still in flight still shows the edit on reselect', async ({
  openBook,
  page,
  selectChapter,
  sandbox,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter One')
  await selectChapter('Chapter Two')
  await selectChapter('Chapter One')

  let releasePreview: () => void
  const previewHeld = new Promise<void>((resolve) => {
    releasePreview = resolve
  })
  await page.route('**/chapters/chapter-1/preview', async (route) => {
    await previewHeld
    await route.continue()
  })

  await replaceContent(page, 'INFLIGHT SWITCH MARKER TEXT')
  // Generous margin past the preview debounce, so the push has fired and is now held by the route
  await page.waitForTimeout(300)

  await selectChapter('Chapter Two')
  releasePreview!()
  // Lets the held response finish resolving/caching before we come back
  await page.waitForTimeout(300)

  await selectChapter('Chapter One')
  await expect.poll(() => displayFrameText(page)).toContain('INFLIGHT SWITCH MARKER TEXT')

  const onDisk = readFileSync(chapterPath(sandbox, 'field-notes', 'chapter-1.mdx'), 'utf-8')
  expect(onDisk).toContain('INFLIGHT SWITCH MARKER TEXT')
})
