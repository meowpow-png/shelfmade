import { expect, test } from './test'
import { displayFrameText } from './pagination-helpers'

test.use({ editorServerOptions: { portBase: 10099 } })

test('switching to an already-cached chapter is not blocked behind an unrelated in-flight compute pass', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')

  // Warms every chapter's cache entry so the switch below is a pure cache hit
  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  await selectChapter('Chapter One')
  await expect.poll(() => displayFrameText(page)).toMatch(/the harbour at dawn/i)

  let releaseBackgroundFetch: () => void
  const backgroundFetchHeld = new Promise<void>((resolve) => {
    releaseBackgroundFetch = resolve
  })
  let backgroundFetchSeen = false
  // A new chapter's background-pagination fetch is the only pass holding queueComputeWork here
  await page.route('**/field-notes-preview-body', async (route) => {
    backgroundFetchSeen = true
    await backgroundFetchHeld
    await route.continue()
  })

  await page.getByRole('button', { name: 'Add chapter' }).click()
  await expect.poll(() => backgroundFetchSeen).toBe(true)

  // Chapter Two is already cached, so this switch must not wait on the held background pass
  await selectChapter('Chapter Two')
  await expect.poll(() => displayFrameText(page)).toMatch(/weather and the town/i)

  releaseBackgroundFetch!()
  // The held background pass still finishes its own caching, unaffected by the switch jumping ahead of it
  await selectChapter('Untitled chapter')
  await expect.poll(() => displayFrameText(page)).not.toMatch(/weather and the town/i)
})
