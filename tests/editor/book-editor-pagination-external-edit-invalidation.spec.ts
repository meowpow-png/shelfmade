import { readFileSync, writeFileSync } from 'node:fs'

import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'
import { displayFrameText, getPageOffset } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: 10199 } })

const LONG_PADDING = Array(120).fill('A padding sentence added to force extra pages. ').join('')

test('switching to a non-selected chapter edited on disk shows the edit, not the stale cache', async ({
  openBook,
  page,
  selectChapter,
  sandbox,
}) => {
  await openBook('field-notes')

  // Warms Chapter Three's cache entry before it's edited out from under it
  await selectChapter('Chapter Three')
  await selectChapter('Chapter One')

  // Stalls the unrelated HMR full-remount so it can't coincidentally repaginate Chapter Three and mask a stale switch
  let releasePreviewBody: () => void
  const previewBodyHeld = new Promise<void>((resolve) => {
    releasePreviewBody = resolve
  })
  await page.route('**/field-notes-preview-body', async (route) => {
    await previewBodyHeld
    await route.continue()
  })

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-3.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace("The Lighthouse Keeper's Garden", 'A New Heading'))

  await selectChapter('Chapter Three')
  // A stale cache entry applies synchronously (no fetch), so this is never masked by the held route
  await expect.poll(() => displayFrameText(page)).not.toContain("The Lighthouse Keeper's Garden")

  releasePreviewBody!()
  await expect.poll(() => displayFrameText(page)).toContain('A New Heading')
})

test('an on-disk edit to a non-selected chapter still cascades its new page count to a later chapter', async ({
  openBook,
  page,
  selectChapter,
  sandbox,
}) => {
  await openBook('field-notes')

  // Warms every chapter's cache entry, including Chapter Three's offset ahead of the edit
  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  const originalOffset = await getPageOffset(page)

  await selectChapter('Chapter One')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, `${original}\n${LONG_PADDING}`)

  await selectChapter('Chapter Three')
  await expect.poll(() => getPageOffset(page)).toBeGreaterThan(originalOffset)
})
