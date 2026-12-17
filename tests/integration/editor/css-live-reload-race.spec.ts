import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from './test'
import { displayFrameText, holdOwnPreviewFetch } from './pagination-helpers'

function displayFrame(page: Parameters<typeof displayFrameText>[0]) {
  return page.frames().find((candidate) => candidate.url().includes('-display-frame'))!
}

function cssReloadsHandled(page: Parameters<typeof displayFrameText>[0]): Promise<number> {
  return page.evaluate(() => window.__SHELFMADE_CSS_RELOADS_HANDLED__ ?? 0)
}

function cssChangesReceived(page: Parameters<typeof displayFrameText>[0]): Promise<number> {
  return page.evaluate(() => window.__SHELFMADE_CSS_CHANGES_RECEIVED__ ?? 0)
}

test('a live chapter edit racing a CSS edit does not deadlock', async ({
  openBook,
  page,
  sandbox,
}) => {
  const cssFile = join(sandbox.root, 'books', 'field-notes', 'pull-quote.css')
  const baseline = readFileSync(cssFile, 'utf-8').replace('var(--color-accent)', '#222222')
  writeFileSync(cssFile, baseline)

  await openBook('field-notes')
  const reloadsBefore = await cssReloadsHandled(page)
  const changesBefore = await cssChangesReceived(page)

  // Holds the chapter edit's own preview fetch so its mount can't reach queueComputeWork
  // until this test has forced the CSS change to be enqueued ahead of it, deterministically
  const heldEdit = await holdOwnPreviewFetch(page)

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('RaceMarkerOne ')
  await expect.poll(() => heldEdit.wasSeen()).toBe(true)

  writeFileSync(cssFile, baseline.replace('#222222', '#00aaff'))
  // Confirms the CSS work was enqueued into the shared compute queue before releasing the edit
  await expect.poll(() => cssChangesReceived(page)).toBe(changesBefore + 1)

  heldEdit.release()

  // Proves the CSS-change mechanism fired, since the chapter edit alone can repaginate too
  await expect.poll(() => cssReloadsHandled(page)).toBe(reloadsBefore + 1)
  await expect.poll(() => displayFrameText(page)).toContain('RaceMarkerOne')
  await expect
    .poll(() =>
      displayFrame(page)
        .locator('.pull-quote-text')
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe('rgb(0, 170, 255)')
})
