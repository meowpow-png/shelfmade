import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from './test'

test('typing the exact title enables delete and removes the book end-to-end', async ({
  booksPageServer,
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()

  await expect(page.getByRole('dialog')).toBeVisible()
  // noinspection SqlNoDataSourceInspection
  await expect(page.locator('.book-delete-title')).toHaveText(
    'Delete “Field Notes from a Small Coast”?',
  )

  const confirmButton = page.getByRole('button', { name: 'Delete', exact: true })
  await expect(confirmButton).toBeDisabled()

  const input = page.getByRole('textbox')
  await input.fill('Field Notes from a Small Coas')
  await expect(confirmButton).toBeDisabled()

  await input.fill('Field Notes from a Small Coast')
  await expect(confirmButton).toBeEnabled()

  await confirmButton.click()

  await expect(page.getByText('Field Notes from a Small Coast', { exact: true })).toHaveCount(0)
  expect(existsSync(join(booksPageServer.sandbox.root, 'books', 'field-notes'))).toBe(false)
})

test('the delete dialog does not carry over a previous book’s typed title', async ({
  openBooksPage,
  page,
}) => {
  await openBooksPage()

  // Delete Field Notes end-to-end, going through the real confirm path (not Cancel)
  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('textbox').fill('Field Notes from a Small Coast')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('Field Notes from a Small Coast', { exact: true })).toHaveCount(0)

  // Open the dialog for a different book
  await page.getByRole('button', { name: 'Actions for How to Be a Good Dog Mom' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()

  await expect(page.getByRole('textbox')).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled()
})

test('deleting a slug with no matching book returns 404', async ({ booksPageServer }) => {
  const response = await booksPageServer.delete('no-such-book')
  expect(response.status()).toBe(404)
})

test('a failed delete request leaves the row in place', async ({ openBooksPage, page }) => {
  await openBooksPage()

  await page.route('**/books/field-notes', async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue()
      return
    }
    await route.fulfill({ status: 500 })
  })

  await page.getByRole('button', { name: 'Actions for Field Notes from a Small Coast' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('textbox').fill('Field Notes from a Small Coast')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()

  await expect(page.getByText('Field Notes from a Small Coast', { exact: true })).toBeVisible()
})
