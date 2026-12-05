import { expect, test } from './test'

async function deleteAllBooks(booksPageServer: { delete: (slug: string) => Promise<unknown> }) {
  for (const slug of ['field-notes', 'good-dog-mom', 'pocket-tales']) {
    await booksPageServer.delete(slug)
  }
}

test('deleting every book hides the header and shows the empty state', async ({
  booksPageServer,
  openBooksPage,
  page,
}) => {
  await deleteAllBooks(booksPageServer)
  await openBooksPage()

  await expect(page.locator('.books-header')).toHaveCount(0)
  await expect(page.locator('.books-empty-icon')).toBeVisible()
  await expect(page.locator('.books-empty-title')).toHaveText('Every book starts somewhere')
  await expect(page.locator('.books-empty-description')).toHaveText(
    'Create your first book to start writing and designing.',
  )
})

test('the empty state’s + New book button opens the create dialog', async ({
  booksPageServer,
  openBooksPage,
  page,
}) => {
  await deleteAllBooks(booksPageServer)
  await openBooksPage()

  await page.locator('.books-empty-add').click()

  await expect(page.getByPlaceholder('Book title')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Create' })).toBeDisabled()
})

test('creating a book from the empty state navigates to its editor', async ({
  booksPageServer,
  openBooksPage,
  page,
}) => {
  await deleteAllBooks(booksPageServer)
  await openBooksPage()

  await page.locator('.books-empty-add').click()
  await page.getByPlaceholder('Book title').fill('First Book Back')
  await page.getByRole('button', { name: 'Create' }).click()

  await page.waitForURL(`${booksPageServer.baseURL}/book-1.html`)
  await expect(page.locator('.editor-empty-title')).toHaveText('Your story starts here')
})
