import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { PREVIEW_REMOUNT_DEBOUNCE_MS } from '../../src/cli/vite-server'
import { expect, test } from './test'
import { displayFrameText, getPageOffset } from './pagination-helpers'

function displayFrame(page: Parameters<typeof displayFrameText>[0]) {
  return page.frames().find((candidate) => candidate.url().includes('-display-frame'))!
}

// Marks the live compute frame so a later check can tell whether it was torn down and recreated
async function markComputeFrame(page: Parameters<typeof displayFrameText>[0]) {
  await page.evaluate(() => {
    document
      .querySelector('iframe[src*="-preview-frame"]')
      ?.setAttribute('data-test-marker', 'before-edit')
  })
}

function computeFrameWasReset(page: Parameters<typeof displayFrameText>[0]): Promise<boolean> {
  return page.evaluate(
    () => document.querySelector('iframe[data-test-marker="before-edit"]') === null,
  )
}

test('a book-dir CSS edit updates the live preview', async ({ openBook, page, sandbox }) => {
  const cssFile = join(sandbox.root, 'books', 'field-notes', 'pull-quote.css')
  // Baseline written before the page even loads, so the later edit is the only possible cause of the change
  const baseline = readFileSync(cssFile, 'utf-8').replace('var(--color-accent)', '#111111')
  writeFileSync(cssFile, baseline)

  await openBook('field-notes')
  await expect
    .poll(() =>
      displayFrame(page)
        .locator('.pull-quote-text')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe('rgb(17, 17, 17)')

  writeFileSync(cssFile, baseline.replace('#111111', '#ff00aa'))

  await expect
    .poll(() =>
      displayFrame(page)
        .locator('.pull-quote-text')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe('rgb(255, 0, 170)')
})

test('a component CSS edit notifies every book that imports it', async ({
  openBook,
  page,
  sandbox,
  editorBaseURL,
}) => {
  await openBook('good-dog-mom')
  const fieldNotesPage = await page.context().newPage()
  await fieldNotesPage.goto(`${editorBaseURL}/field-notes.html`)
  await fieldNotesPage.waitForFunction(
    () => document.getElementById('book-root')?.style.visibility === '',
  )

  const fieldNotesReloadsBefore = await fieldNotesPage.evaluate(
    () => window.__SHELFMADE_CSS_RELOADS_HANDLED__ ?? 0,
  )

  const cssFile = join(sandbox.root, 'components', 'insight.css')
  const original = readFileSync(cssFile, 'utf-8')
  writeFileSync(cssFile, original.replace('var(--color-accent)', '#00ff11'))

  // good-dog-mom renders .insight-label, so its color is a direct signal
  await expect
    .poll(() =>
      displayFrame(page)
        .locator('.insight-label')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe('rgb(0, 255, 17)')

  // field-notes never renders .insight-label, so the hot-reload counter is the only signal
  await expect
    .poll(() => fieldNotesPage.evaluate(() => window.__SHELFMADE_CSS_RELOADS_HANDLED__ ?? 0))
    .toBe(fieldNotesReloadsBefore + 1)

  await fieldNotesPage.close()
})

test('a CSS edit re-paginates every cached chapter, not just the selected one', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  const originalOffset = await getPageOffset(page)
  await selectChapter('Chapter One')

  const cssFile = join(sandbox.root, 'books', 'field-notes', 'book.css')
  const original = readFileSync(cssFile, 'utf-8')
  writeFileSync(cssFile, original.replace('line-height: 16pt;', 'line-height: 40pt;'))

  await selectChapter('Chapter Three')
  await expect.poll(() => getPageOffset(page)).toBeGreaterThan(originalOffset)
})

test('a CSS edit to another book is ignored', async ({ openBook, page, sandbox }) => {
  await openBook('field-notes')
  await markComputeFrame(page)

  const cssFile = join(sandbox.root, 'books', 'good-dog-mom', 'book.css')
  const original = readFileSync(cssFile, 'utf-8')
  writeFileSync(cssFile, original.replace('#c2653f', '#123456'))

  // No positive signal to await, so give the remount debounce a margin to (not) fire
  await page.waitForTimeout(PREVIEW_REMOUNT_DEBOUNCE_MS * 2)
  expect(await computeFrameWasReset(page)).toBe(false)
})
