import { expect, test } from './test'

// First openBook just warms the worker's server, so the second mounts Editor fast enough to race the click
test('selecting a chapter right after a warm reopen is not reverted once Editor mounts', async ({
  openBook,
  page,
}) => {
  await openBook('field-notes')
  await expect(page.locator('.chapter-nav')).toBeVisible()

  await openBook('field-notes')
  await page.getByRole('button', { name: 'Chapter Two', exact: true }).click()

  await expect(page.locator('.editor-chapter-title')).toHaveText('Chapter Two')
  await expect(page.getByRole('button', { name: 'Chapter Two', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  )
})
