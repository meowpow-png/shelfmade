import { readFileSync, writeFileSync } from 'node:fs'
import { type Page } from '@playwright/test'

import {
  HMR_REMOUNT_SUPPRESS_WINDOW_MS,
  PREVIEW_REMOUNT_DEBOUNCE_MS,
} from '../../src/cli/vite-server'
import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'

// Strips zero-width hyphenation markers pagedjs inserts between letters, which break toContain()
function displayFrameText(page: Page): Promise<string> {
  const frame = page.frames().find((candidate) => candidate.url().includes('-display-frame'))!
  return frame
    .locator('body')
    .innerText()
    .then((text) => text.replace(/[\u200B\u2060]/g, ''))
}

// Replaces the whole body, unlike typeInContent's prepend, so edits are mutually exclusive
async function replaceContent(page: Page, text: string) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Control+Shift+End')
  await page.keyboard.type(text)
}

function mountPushesSettled(page: Page): Promise<number> {
  return page.evaluate(() => window.__SHELFMADE_MOUNT_PUSHES_SETTLED__ ?? 0)
}

// Waits for a push's fate (applied or dropped as stale) to be decided, instead of guessing a delay
async function waitForMountPushSettled(page: Page, before: number) {
  await expect.poll(() => mountPushesSettled(page)).toBeGreaterThan(before)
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

test('a preview response that resolves out of order never overwrites a newer one', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter One')

  let requestCount = 0
  let releaseFirst: (() => void) | undefined

  await page.route('**/books/field-notes/chapters/chapter-1/preview', async (route) => {
    requestCount++
    // Holds the first push's response until the test releases it
    if (requestCount === 1) await new Promise<void>((resolve) => (releaseFirst = resolve))
    await route.continue()
  })

  await replaceContent(page, 'SequenceGuardMarkerA')
  await expect.poll(() => requestCount).toBe(1)

  await replaceContent(page, 'SequenceGuardMarkerB')
  await expect.poll(() => displayFrameText(page)).toContain('SequenceGuardMarkerB')

  const settledBefore = await mountPushesSettled(page)
  const firstResponse = page.waitForResponse('**/books/field-notes/chapters/chapter-1/preview')
  releaseFirst?.()
  await firstResponse
  await waitForMountPushSettled(page, settledBefore)

  await expect.poll(() => displayFrameText(page)).toContain('SequenceGuardMarkerB')
  expect(await displayFrameText(page)).not.toContain('SequenceGuardMarkerA')
})

test('stale responses are dropped even after another stale one was already rejected', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Two')

  let requestCount = 0
  const release: Array<() => void> = []

  await page.route('**/books/field-notes/chapters/chapter-2/preview', async (route) => {
    const index = requestCount++
    // Holds the first two responses; only the third (newest) resolves immediately
    if (index < 2) await new Promise<void>((resolve) => (release[index] = resolve))
    await route.continue()
  })

  await replaceContent(page, 'SequenceGuardMarkerA')
  await expect.poll(() => requestCount).toBe(1)

  await replaceContent(page, 'SequenceGuardMarkerB')
  await expect.poll(() => requestCount).toBe(2)

  await replaceContent(page, 'SequenceGuardMarkerC')
  await expect.poll(() => displayFrameText(page)).toContain('SequenceGuardMarkerC')

  let settledBefore = await mountPushesSettled(page)
  const secondResponse = page.waitForResponse('**/books/field-notes/chapters/chapter-2/preview')
  release[0]?.()
  await secondResponse
  await waitForMountPushSettled(page, settledBefore)
  await expect.poll(() => displayFrameText(page)).toContain('SequenceGuardMarkerC')
  expect(await displayFrameText(page)).not.toContain('SequenceGuardMarkerA')

  settledBefore = await mountPushesSettled(page)
  const thirdResponse = page.waitForResponse('**/books/field-notes/chapters/chapter-2/preview')
  release[1]?.()
  await thirdResponse
  await waitForMountPushSettled(page, settledBefore)
  await expect.poll(() => displayFrameText(page)).toContain('SequenceGuardMarkerC')
  expect(await displayFrameText(page)).not.toContain('SequenceGuardMarkerB')
})

test('a second push arriving mid-mount replaces a first one already coalesced, not just queues behind it', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter One')

  let requestCount = 0
  const release: Array<() => void> = []

  await page.route('**/books/field-notes/chapters/chapter-1/preview', async (route) => {
    const index = requestCount++
    await new Promise<void>((resolve) => (release[index] = resolve))
    await route.continue()
  })

  await replaceContent(page, 'CoalesceMarkerB')
  await expect.poll(() => requestCount).toBe(1)

  await replaceContent(page, 'CoalesceMarkerC')
  await expect.poll(() => requestCount).toBe(2)

  await replaceContent(page, 'CoalesceMarkerD')
  await expect.poll(() => requestCount).toBe(3)

  // D must replace C's coalesced sequence, not just its html, or it gets dropped as stale
  const settledBefore = await mountPushesSettled(page)
  release[0]!()
  release[1]!()
  release[2]!()

  await expect.poll(() => displayFrameText(page)).toContain('CoalesceMarkerD')
  // Waits for all three pushes' fates (applied or dropped) to settle, instead of guessing a delay
  await expect.poll(() => mountPushesSettled(page)).toBeGreaterThanOrEqual(settledBefore + 3)
  expect(await displayFrameText(page)).toContain('CoalesceMarkerD')
  expect(await displayFrameText(page)).not.toContain('CoalesceMarkerC')
})

test('the HMR-triggered remount defers to a recent live push instead of racing it', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter One')

  let previewBodyRequests = 0
  await page.route('**/field-notes-preview-body', async (route) => {
    previewBodyRequests++
    await route.continue()
  })

  await replaceContent(page, 'HmrSuppressMarker')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-1.mdx')
  // Confirms the save actually reached disk, so a real HMR trigger is what's being suppressed
  await expect.poll(() => readFileSync(chapterFile, 'utf-8')).toContain('HmrSuppressMarker')

  // Must outlast the suppress window plus the remount debounce
  await page.waitForTimeout(HMR_REMOUNT_SUPPRESS_WINDOW_MS + PREVIEW_REMOUNT_DEBOUNCE_MS + 100)
  expect(previewBodyRequests).toBe(0)
})

test('the HMR-triggered remount still fires once there is no recent live push to defer to', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')
  await selectChapter('Chapter Two')

  let previewBodyRequests = 0
  await page.route('**/field-notes-preview-body', async (route) => {
    previewBodyRequests++
    await route.continue()
  })

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, `${original}\nExternally appended paragraph.\n`)

  await expect.poll(() => previewBodyRequests).toBeGreaterThan(0)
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
