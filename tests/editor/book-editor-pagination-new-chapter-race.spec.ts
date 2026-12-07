import { expect, test } from './test'
import { displayFrameText } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: 9699 } })

test('selecting a brand-new chapter before its background pagination finishes never crashes, and self-corrects once it lands', async ({
  chapter,
  openBook,
  page,
}) => {
  await openBook('field-notes')

  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  let releaseBackgroundFetch: () => void
  const backgroundFetchHeld = new Promise<void>((resolve) => {
    releaseBackgroundFetch = resolve
  })
  let backgroundFetchSeen = false
  // Holding this fetch reproduces the race, since queueComputeWork serializes passes behind it
  await page.route('**/field-notes-preview-body', async (route) => {
    backgroundFetchSeen = true
    await backgroundFetchHeld
    await route.continue()
  })

  await page.getByRole('button', { name: 'Add chapter' }).click()
  const renameInput = page.locator('.chapter-nav-rename')
  await expect(renameInput).toBeVisible()
  await expect.poll(() => backgroundFetchSeen).toBe(true)

  await renameInput.press('Enter')
  await expect(chapter('Untitled chapter')).toBeVisible()

  // Queued behind the held background pass, so the display still holds the prior chapter
  expect(await displayFrameText(page)).toMatch(/chapter\s+one/i)
  expect(pageErrors).toEqual([])

  releaseBackgroundFetch!()
  await expect.poll(() => displayFrameText(page)).toMatch(/untitled\s+chapter/i)
  expect(pageErrors).toEqual([])
})
