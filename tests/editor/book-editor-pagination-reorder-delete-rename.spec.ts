import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { chapterPath, type BookSandbox } from '../book-sandbox'
import { expect, test } from './test'
import { displayFrameText, getOwnPageCount, getPageOffset } from './pagination-helpers'

const ORIGINAL_CONTENT = resolve(__dirname, '../../examples/sample-book/books/field-notes/content')

// Tests mutate order/content/files, and share a worker-scoped sandbox, so each needs a clean slate
function resetFieldNotes(sandbox: BookSandbox) {
  for (const file of ['chapter-1.mdx', 'chapter-2.mdx', 'chapter-3.mdx']) {
    copyFileSync(resolve(ORIGINAL_CONTENT, file), chapterPath(sandbox, 'field-notes', file))
  }
}

test.describe.configure({ mode: 'serial' })
test.use({ editorServerOptions: { portBase: 9799 } })
test.beforeEach(async ({ sandbox }) => resetFieldNotes(sandbox))

test('reordering a chapter recomputes every offset to match the new order', async ({
  editorBaseURL,
  openBook,
  page,
  request,
  selectChapter,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter One')
  const countOne = await getOwnPageCount(page)

  // Moves Chapter Three to first position: new order is Three, One, Two
  const response = await request.put(
    `${editorBaseURL}/books/field-notes/chapters/chapter-3/order`,
    {
      data: '1',
    },
  )
  expect(response.status()).toBe(200)

  await selectChapter('Chapter Three')
  await expect.poll(() => getPageOffset(page)).toBe(0)
  const countThree = await getOwnPageCount(page)

  await selectChapter('Chapter One')
  await expect.poll(() => getPageOffset(page)).toBe(countThree)

  await selectChapter('Chapter Two')
  await expect.poll(() => getPageOffset(page)).toBe(countThree + countOne)
})

test('deleting a chapter shifts later chapters down by its own page count', async ({
  editorBaseURL,
  openBook,
  page,
  request,
  selectChapter,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter One')
  const countOne = await getOwnPageCount(page)

  const response = await request.delete(`${editorBaseURL}/books/field-notes/chapters/chapter-2`)
  expect(response.status()).toBe(200)

  // The delete lands via the chapters-store's HMR-driven refetch, not this request's response
  await expect(page.getByRole('button', { name: 'Chapter Two', exact: true })).toHaveCount(0)
  await selectChapter('Chapter Three')
  await expect.poll(() => displayFrameText(page)).toMatch(/chapter\s+three/i)
  await expect.poll(() => getPageOffset(page)).toBe(countOne)
})

test('renaming a chapter leaves its pagination and offsets untouched', async ({
  editorBaseURL,
  openBook,
  page,
  request,
  selectChapter,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter One')
  const countOne = await getOwnPageCount(page)
  await selectChapter('Chapter Two')
  const offsetBefore = await getPageOffset(page)

  let previewBodyRequests = 0
  await page.route('**/field-notes-preview-body', async (route) => {
    previewBodyRequests++
    await route.continue()
  })

  const response = await request.put(
    `${editorBaseURL}/books/field-notes/chapters/chapter-1/title`,
    { data: 'Renamed Chapter' },
  )
  expect(response.status()).toBe(200)

  await expect(page.locator('.chapter-nav-item', { hasText: 'Renamed Chapter' })).toBeVisible()
  expect(await getPageOffset(page)).toBe(offsetBefore)
  expect(previewBodyRequests).toBe(0)
  expect(offsetBefore).toBe(countOne)
})
