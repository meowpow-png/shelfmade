import { expect, test } from './test'

test('book editor page keeps book-editor.css winning its tie with tokens.css', async ({
  openBook,
  page,
}) => {
  await openBook('field-notes')

  // tokens.css sets body { align-items: center }
  const alignItems = await page.evaluate(() => getComputedStyle(document.body).alignItems)
  expect(alignItems).toBe('stretch')
})

test('books index page keeps index.css winning its tie with tokens.css', async ({
  editorBaseURL,
  page,
}) => {
  await page.goto(`${editorBaseURL}/`)

  // tokens.css sets body { display: flex }
  const display = await page.evaluate(() => getComputedStyle(document.body).display)
  expect(display).toBe('block')
})
