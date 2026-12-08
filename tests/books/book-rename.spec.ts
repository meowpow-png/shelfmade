import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from './test'

function bookJsonPath(sandboxRoot: string, slug: string) {
  return join(sandboxRoot, 'books', slug, 'book.json')
}

function readBookJson(sandboxRoot: string, slug: string): unknown {
  return JSON.parse(readFileSync(bookJsonPath(sandboxRoot, slug), 'utf-8'))
}

test('renaming updates the title, trims it, and leaves the slug untouched', async ({
  booksPageServer,
}) => {
  const response = await booksPageServer.rename('field-notes', '  Coastal Field Notes  ')

  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ slug: 'field-notes', title: 'Coastal Field Notes' })
  expect(readBookJson(booksPageServer.sandbox.root, 'field-notes')).toEqual({
    title: 'Coastal Field Notes',
  })
})

test('renaming preserves other book.json fields', async ({ booksPageServer }) => {
  const response = await booksPageServer.rename('pocket-tales', 'Kurze Geschichten')

  expect(response.status()).toBe(200)
  expect(readBookJson(booksPageServer.sandbox.root, 'pocket-tales')).toEqual({
    title: 'Kurze Geschichten',
    lang: 'de',
    pageFormat: 'A6',
  })
})

test('renaming a book with no book.json creates one', async ({ booksPageServer }) => {
  rmSync(bookJsonPath(booksPageServer.sandbox.root, 'good-dog-mom'))

  const response = await booksPageServer.rename('good-dog-mom', 'A Very Good Dog Mom')

  expect(response.status()).toBe(200)
  expect(readBookJson(booksPageServer.sandbox.root, 'good-dog-mom')).toEqual({
    title: 'A Very Good Dog Mom',
  })
})

test('a blank title is rejected without touching book.json', async ({ booksPageServer }) => {
  const before = readFileSync(bookJsonPath(booksPageServer.sandbox.root, 'field-notes'), 'utf-8')

  const response = await booksPageServer.rename('field-notes', '   ')

  expect(response.status()).toBe(400)
  expect(readFileSync(bookJsonPath(booksPageServer.sandbox.root, 'field-notes'), 'utf-8')).toEqual(
    before,
  )
})

test('a title over the length limit is rejected', async ({ booksPageServer }) => {
  const response = await booksPageServer.rename('field-notes', 'x'.repeat(201))

  expect(response.status()).toBe(400)
})

test('renaming an unknown slug returns 404', async ({ booksPageServer }) => {
  const response = await booksPageServer.rename('no-such-book', 'New Title')

  expect(response.status()).toBe(404)
  expect(existsSync(join(booksPageServer.sandbox.root, 'books', 'no-such-book'))).toBe(false)
})

test('clicking Rename swaps the title for a focused, pre-selected input', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()

  const input = page.locator('.book-row-rename')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Field Notes from a Small Coast')
  const selection = await input.evaluate((element: HTMLInputElement) => ({
    start: element.selectionStart,
    end: element.selectionEnd,
  }))
  expect(selection).toEqual({ start: 0, end: 'Field Notes from a Small Coast'.length })
})

test('pressing Enter commits the new title, leaving the slug and Open link untouched', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('Coastal Field Notes')
  await page.locator('.book-row-rename').press('Enter')

  await expect(page.locator('.book-row-rename')).toHaveCount(0)
  const row = page.locator('.book-row', { hasText: 'Coastal Field Notes' })
  await expect(row.locator('.book-row-path')).toHaveText('/books/field-notes')
  await expect(row.getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'field-notes.html')
})

test('pressing Escape cancels the rename with no request sent', async ({ openBooksPage, page }) => {
  await openBooksPage()

  let titlePutFired = false
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/field-notes/title')) {
      titlePutFired = true
    }
  })

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('Should not be saved')
  await page.locator('.book-row-rename').press('Escape')

  await expect(page.locator('.book-row-rename')).toHaveCount(0)
  expect(titlePutFired).toBe(false)
  await expect(page.getByText('Field Notes from a Small Coast', { exact: true })).toBeVisible()
})

test('clearing the input and blurring keeps the old title with no request sent', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  let titlePutFired = false
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/field-notes/title')) {
      titlePutFired = true
    }
  })

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('   ')
  // Clicking elsewhere blurs the input, same as a real user moving on
  await page.getByRole('heading', { name: 'Your books' }).click()

  await expect(page.locator('.book-row-rename')).toHaveCount(0)
  expect(titlePutFired).toBe(false)
  await expect(page.getByText('Field Notes from a Small Coast', { exact: true })).toBeVisible()
})

test('renaming one row disables every other row menu until it resolves', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()

  await expect(
    page.getByRole('button', { name: 'Actions for How to Be a Good Dog Mom' }),
  ).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Actions for Kleine Geschichten' })).toBeDisabled()

  await page.locator('.book-row-rename').press('Escape')

  await expect(
    page.getByRole('button', { name: 'Actions for How to Be a Good Dog Mom' }),
  ).toBeEnabled()
})

test('renaming a book shows the new title immediately, without waiting for the write', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  let releaseTitlePut: () => void
  const titlePutHeld = new Promise<void>((resolve) => {
    releaseTitlePut = resolve
  })
  await page.route('**/books/field-notes/title', async (route) => {
    await titlePutHeld
    await route.continue()
  })

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('Coastal Field Notes')
  await page.locator('.book-row-rename').press('Enter')

  // Optimistic: shows the new title immediately, before the write resolves
  await expect(page.getByText('Coastal Field Notes', { exact: true })).toBeVisible()

  releaseTitlePut!()

  // The server's confirmation does not cause a second flash
  await expect(page.getByText('Coastal Field Notes', { exact: true })).toBeVisible()
})

test('a failed rename request reverts to the old title', async ({ openBooksPage, page }) => {
  await openBooksPage()

  let releaseTitlePut: () => void
  const titlePutHeld = new Promise<void>((resolve) => {
    releaseTitlePut = resolve
  })
  await page.route('**/books/field-notes/title', async (route) => {
    await titlePutHeld
    await route.fulfill({ status: 500 })
  })

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('Should not persist')
  await page.locator('.book-row-rename').press('Enter')

  // Optimistic: shows the new title immediately, before the write settles
  await expect(page.getByText('Should not persist', { exact: true })).toBeVisible()

  releaseTitlePut!()

  // Reverts once the failure comes back
  await expect(page.getByText('Field Notes from a Small Coast', { exact: true })).toBeVisible()
})

test('a second rename fired before the first resolves must not be overwritten by the stale response', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  let releaseFirstPut: () => void
  let releaseSecondPut: () => void
  const firstPutHeld = new Promise<void>((resolve) => {
    releaseFirstPut = resolve
  })
  const secondPutHeld = new Promise<void>((resolve) => {
    releaseSecondPut = resolve
  })
  let putCount = 0
  await page.route('**/books/field-notes/title', async (route) => {
    putCount += 1
    await (putCount === 1 ? firstPutHeld : secondPutHeld)
    await route.continue()
  })

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('First')
  await page.locator('.book-row-rename').press('Enter')
  const firstPutDone = page.waitForResponse(
    (response) =>
      response.url().endsWith('/field-notes/title') && response.request().postData() === 'First',
  )

  // The row's menu re-enables before the first PUT resolves, letting a second rename fire early
  await expect(page.getByRole('button', { name: 'Actions for First' })).toBeEnabled()

  await page.getByRole('button', { name: 'Actions for First' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.locator('.book-row-rename').fill('Second')
  await page.locator('.book-row-rename').press('Enter')
  const secondPutDone = page.waitForResponse(
    (response) =>
      response.url().endsWith('/field-notes/title') && response.request().postData() === 'Second',
  )

  releaseSecondPut!()
  await secondPutDone
  await expect(page.getByText('Second', { exact: true })).toBeVisible()

  releaseFirstPut!()
  await firstPutDone

  // toBeVisible() stops at the first match, so wait for the stale .then to land and be dropped
  await expect
    .poll(() => page.evaluate(() => window.__SHELFMADE_RENAME_RESPONSES_HANDLED__))
    .toBe(2)

  await expect(page.getByText('Second', { exact: true })).toBeVisible()
})
