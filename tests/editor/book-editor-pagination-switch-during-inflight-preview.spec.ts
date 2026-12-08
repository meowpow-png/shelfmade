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

  const previewRequested = page.waitForRequest('**/chapters/chapter-1/preview')
  await replaceContent(page, 'INFLIGHT SWITCH MARKER TEXT')
  // Confirms the push has actually fired and is now held by the route
  await previewRequested

  await selectChapter('Chapter Two')
  const previewReceived = page.waitForResponse('**/chapters/chapter-1/preview')
  releasePreview!()
  // Confirms the held response has actually landed before we come back
  await previewReceived

  await selectChapter('Chapter One')
  await expect.poll(() => displayFrameText(page)).toContain('INFLIGHT SWITCH MARKER TEXT')

  const onDisk = readFileSync(chapterPath(sandbox, 'field-notes', 'chapter-1.mdx'), 'utf-8')
  expect(onDisk).toContain('INFLIGHT SWITCH MARKER TEXT')
})
