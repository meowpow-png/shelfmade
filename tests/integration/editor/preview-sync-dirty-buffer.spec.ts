import { readFileSync, writeFileSync } from 'node:fs'

import { CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS } from '@/server/watch'
import { chapterPath } from '../../book-sandbox'
import { expect, test } from './test'
import { countRequestsTo, displayFrameText, replaceContent } from './pagination-helpers'

test('a clean active chapter keeps the preview on its own buffer during an external edit', async ({
  chapter,
  openBook,
  page,
  sandbox,
}) => {
  await openBook('field-notes')

  const selectedChapter = chapter('Chapter One')
  // Guards against the external edit landing before the editor has actually mounted a buffer for this chapter
  await expect(selectedChapter.locator('.cm-content')).toBeVisible()
  const previewBefore = await displayFrameText(page)

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace('The Harbour at Dawn', 'CleanBufferExternalEdit'))

  await expect(selectedChapter.locator('.editor-conflict-banner')).toBeVisible()
  expect(await displayFrameText(page)).toBe(previewBefore)
  expect(await displayFrameText(page)).not.toContain('CleanBufferExternalEdit')
})

test('a frontmatter-only external change to a clean active chapter still pushes a fresh preview', async ({
  chapter,
  openBook,
  page,
  sandbox,
}) => {
  await openBook('field-notes')

  const selectedChapter = chapter('Chapter One')

  const previewPushes = countRequestsTo(page, /\/chapters\/chapter-1\/preview$/)
  const pushesBefore = previewPushes()

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace('title: "Chapter One"', 'title: "Renamed Chapter"'))

  // The body is untouched, so only the fetch-and-compare fallback catches this and pushes
  await expect.poll(() => previewPushes()).toBeGreaterThan(pushesBefore)
  await expect(selectedChapter.locator('.editor-conflict-banner')).toHaveCount(0)
})

test('a dirty active chapter keeps the preview on its own buffer during an external edit', async ({
  openBook,
  page,
  sandbox,
}) => {
  await openBook('field-notes')

  // Holds the save indefinitely so lastSynced never catches up and the buffer stays dirty
  await page.route('**/books/field-notes/chapters/chapter-1', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.continue()
      return
    }
    // Left hanging; the sandbox reset after the test tears this route down
    await new Promise<void>(() => {})
  })

  await replaceContent(page, 'DirtyBufferMarker')
  await expect.poll(() => displayFrameText(page)).toContain('DirtyBufferMarker')

  const previewPushes = countRequestsTo(page, /\/chapters\/chapter-1\/preview$/)
  const pushesBefore = previewPushes()

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace('The Harbour at Dawn', 'ExternalEditMarker'))

  // Confirms the chapter-changed handler actually re-pushed the buffer, not that nothing ran
  await expect.poll(() => previewPushes()).toBeGreaterThan(pushesBefore)

  expect(await displayFrameText(page)).toContain('DirtyBufferMarker')
  expect(await displayFrameText(page)).not.toContain('ExternalEditMarker')
})

test('an external edit before the lazy-loaded editor module resolves falls back to disk without erroring', async ({
  editorBaseURL,
  page,
  sandbox,
}) => {
  let releaseEditorModule: (() => void) | undefined
  await page.route('**/client/Editor.tsx*', async (route) => {
    await new Promise<void>((resolve) => {
      releaseEditorModule = resolve
    })
    await route.continue()
  })

  const navigation = page.goto(`${editorBaseURL}/field-notes.html`)
  // Waits for the held request itself, confirming no chapter view has mounted yet
  await expect.poll(() => releaseEditorModule !== undefined).toBe(true)

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, original.replace('The Harbour at Dawn', 'PreMountExternalEdit'))

  await expect.poll(() => displayFrameText(page)).toContain('PreMountExternalEdit')

  releaseEditorModule?.()
  await navigation
  await expect(page.getByRole('button', { name: 'Chapter One', exact: true })).toBeVisible()
})

test("a single debounced event spanning multiple chapters still keeps the active chapter's preview on its buffer", async ({
  openBook,
  page,
  sandbox,
}) => {
  await openBook('field-notes')

  // Holds the save indefinitely so lastSynced never catches up and the buffer stays dirty
  await page.route('**/books/field-notes/chapters/chapter-1', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.continue()
      return
    }
    // Left hanging; the sandbox reset after the test tears this route down
    await new Promise<void>(() => {})
  })

  await replaceContent(page, 'DirtyBufferMarker')
  await expect.poll(() => displayFrameText(page)).toContain('DirtyBufferMarker')

  // Both writes land inside one debounce window, so the server coalesces them into a single chapter-changed event
  const chapter1File = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  const chapter2File = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  writeFileSync(
    chapter1File,
    readFileSync(chapter1File, 'utf-8').replace('The Harbour at Dawn', 'ExternalEditMarker'),
  )
  writeFileSync(chapter2File, `${readFileSync(chapter2File, 'utf-8')}\nBurstEditMarker\n`)

  // No event marks the coalesced update as processed, so a bounded wait proves the buffer wasn't clobbered
  await page.waitForTimeout(CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS + 150)

  expect(await displayFrameText(page)).toContain('DirtyBufferMarker')
  expect(await displayFrameText(page)).not.toContain('ExternalEditMarker')
})
