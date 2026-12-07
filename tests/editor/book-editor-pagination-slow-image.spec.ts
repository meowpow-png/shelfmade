import { expect, test } from './test'

test.use({ editorServerOptions: { portBase: 9299 } })

test('cold-load pagination waits out a slow-loading image instead of racing its layout pass', async ({
  openBook,
  page,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await page.route('**/content/images/map.svg', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    await route.continue()
  })

  await openBook('field-notes')

  expect(pageErrors).toEqual([])
})
