import { expect, test } from './test'

test('cold-load pre-pagination of every chapter does not crash from a stale resize-observer callback', async ({
  openBook,
  page,
}) => {
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))

  await openBook('field-notes')

  // Lets any resize-observer callback pagedjs queued during cold load's per-chapter passes fire
  await page.waitForTimeout(300)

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

  // Lets any resize-observer callback pagedjs queued during the chapter switches fire
  await page.waitForTimeout(300)

  expect(pageErrors).toEqual([])
})
