import { expect, test } from './test'
import { displayFrameText, holdBackgroundPaginationFetch } from './pagination-helpers'

test('selecting a brand-new chapter before its background pagination finishes never crashes, and self-corrects once it lands', async ({
  chapter,
  openBook,
  page,
}) => {
  await openBook('field-notes')

  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  const backgroundFetch = await holdBackgroundPaginationFetch(page)

  await page.getByRole('button', { name: 'Add chapter' }).click()
  const renameInput = page.locator('.chapter-nav-rename')
  await expect(renameInput).toBeVisible()
  await expect.poll(backgroundFetch.wasSeen).toBe(true)

  await renameInput.press('Enter')
  await expect(chapter('Untitled chapter')).toBeVisible()

  // Queued behind the held background pass, so the display still holds the prior chapter
  expect(await displayFrameText(page)).toMatch(/chapter\s+one/i)
  expect(pageErrors).toEqual([])

  backgroundFetch.release()
  await expect.poll(() => displayFrameText(page)).toMatch(/untitled\s+chapter/i)
  expect(pageErrors).toEqual([])
})
