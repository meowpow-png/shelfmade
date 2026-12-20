import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { withOrder } from '@/engine/books'
import { type BookSandbox, chapterPath } from '../../book-sandbox'
import { prepareSandboxPort, expect, test } from './test'
import { getPageOffset } from './pagination-helpers'

// Regression coverage for the precedesInBookOrder reorder race (memory: shelfmade_preview_pipeline_open_bugs)
function seedFieldNoteOrders(sandbox: BookSandbox) {
  for (const [index, file] of ['chapter-1.mdx', 'chapter-2.mdx', 'chapter-3.mdx'].entries()) {
    const path = chapterPath(sandbox, 'field-notes', file)
    writeFileSync(path, withOrder(readFileSync(path, 'utf-8'), index + 1))
  }
}

test.use({
  editorServerOptions: { portBase: prepareSandboxPort(), prepareSandbox: seedFieldNoteOrders },
})

test.beforeEach(async ({ sandbox }) => seedFieldNoteOrders(sandbox))

test('a reorder landing while the initial chapter mount is in flight', async ({
  editorBaseURL,
  page,
  request,
}) => {
  let releaseImage: () => void
  const imageHeld = new Promise<void>((resolve) => {
    releaseImage = resolve
  })
  await page.route('**/content/images/map.svg', async (route) => {
    await imageHeld
    await route.continue()
  })

  const imageRequested = page.waitForRequest('**/content/images/map.svg')
  // Not openBook: it awaits book-root's visibility, which this mount won't reach until releaseImage()
  await page.goto(`${editorBaseURL}/field-notes.html`)
  await imageRequested

  const response = await request.put(
    `${editorBaseURL}/books/field-notes/chapters/chapter-3/order`,
    { data: '1' },
  )
  expect(response.status()).toBe(200)

  await page.getByRole('button', { name: 'Chapter Three', exact: true }).click()

  releaseImage!()

  await expect(page.getByRole('button', { name: 'Chapter Three', exact: true })).toBeVisible()
  await page.waitForFunction(() => document.getElementById('book-root')?.style.visibility === '')

  await expect(page.locator('.chapter-nav-item')).toHaveText([
    'Chapter Three',
    'Chapter One',
    'Chapter Two',
  ])
  expect(await getPageOffset(page)).toBe(0)
})

test('a stale precedesInBookOrder read lets a cached switch apply a stale offset', async ({
  editorBaseURL,
  openBook,
  page,
  request,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')

  // Caches Chapter Three under the pre-reorder order, then returns to Chapter One
  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  const originalOffset = await getPageOffset(page)
  await selectChapter('Chapter One')

  let releaseImage: () => void
  const imageHeld = new Promise<void>((resolve) => {
    releaseImage = resolve
  })
  await page.route('**/content/images/map.svg', async (route) => {
    await imageHeld
    await route.continue()
  })

  const imageRequested = page.waitForRequest('**/content/images/map.svg')
  // A book.css edit forces a real remount of Chapter One, held open by its own image
  const cssFile = join(sandbox.root, 'books', 'field-notes', 'book.css')
  const originalCss = readFileSync(cssFile, 'utf-8')
  writeFileSync(cssFile, originalCss.replace('line-height: 16pt;', 'line-height: 40pt;'))
  await imageRequested

  const response = await request.put(
    `${editorBaseURL}/books/field-notes/chapters/chapter-3/order`,
    { data: '1' },
  )
  expect(response.status()).toBe(200)

  await page.getByRole('button', { name: 'Chapter Three', exact: true }).click()

  releaseImage!()

  await expect(page.getByRole('button', { name: 'Chapter Three', exact: true })).toBeVisible()

  // Chapter Three is now first in book order, so its correct offset is 0, not originalOffset
  expect(originalOffset).toBeGreaterThan(0)
  expect(await getPageOffset(page)).toBe(0)
})
