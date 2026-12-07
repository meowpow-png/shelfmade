import { expect, test } from './test'

test.use({ editorServerOptions: { portBase: 10599 } })

test('the conventional blank line after frontmatter is not shown or editable in the body', async ({
  openBook,
  page,
}) => {
  await openBook('field-notes')

  const pane = await page.locator('.cm-content').innerText()
  expect(pane.startsWith('\n')).toBe(false)
  expect(pane.startsWith('# The Harbour at Dawn')).toBe(true)
})
