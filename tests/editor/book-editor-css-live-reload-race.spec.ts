import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from './test'
import { displayFrameText } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: 10799 } })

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

test('a live chapter edit racing a CSS edit does not deadlock', async ({
  openBook,
  page,
  sandbox,
}) => {
  const cssFile = join(sandbox.root, 'books', 'field-notes', 'pull-quote.css')
  const baseline = readFileSync(cssFile, 'utf-8').replace('var(--color-accent)', '#222222')
  writeFileSync(cssFile, baseline)

  await openBook('field-notes')
  await markComputeFrame(page)

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('RaceMarkerOne ')

  writeFileSync(cssFile, baseline.replace('#222222', '#00aaff'))

  // Proves the CSS-change mechanism fired, since the chapter edit alone can repaginate too
  await expect.poll(() => computeFrameWasReset(page)).toBe(true)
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
