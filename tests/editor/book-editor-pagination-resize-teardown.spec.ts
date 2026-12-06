import { expect, test } from './test'

test.use({ editorServerOptions: { portBase: 9499 } })

test('cold-load pre-pagination of every chapter does not crash from a stale resize-observer callback', async ({
  openBook,
  page,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await openBook('field-notes')

  // Lets any resize-observer callback pagedjs queued during cold load's per-chapter passes fire
  await page.waitForTimeout(1000)

  expect(pageErrors).toEqual([])
})

test('switching through every chapter after cold load does not crash from a stale resize-observer callback', async ({
  openBook,
  page,
  selectChapter,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await openBook('field-notes')

  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  await selectChapter('Chapter One')

  await page.waitForTimeout(1000)

  expect(pageErrors).toEqual([])
})
