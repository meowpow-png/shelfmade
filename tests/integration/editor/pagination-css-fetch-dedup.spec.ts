import { expect, test } from './test'
import { chapterRepaginationCount, countRequestsTo } from './pagination-helpers'

test('book CSS is fetched a fixed number of times, independent of chapter count', async ({
  openBook,
  page,
}) => {
  const bookCss = countRequestsTo(page, /\/books\/field-notes\/book\.css/)
  const componentsCss = countRequestsTo(page, /\/books\/field-notes\/components\.css/)
  const pullQuoteCss = countRequestsTo(page, /\/books\/field-notes\/pull-quote\.css/)

  await openBook('field-notes')

  // Cold load paginates every chapter into the cache; wait for all three before counting
  await expect.poll(() => chapterRepaginationCount(page, 'chapter-1')).toBeGreaterThan(0)
  await expect.poll(() => chapterRepaginationCount(page, 'chapter-2')).toBeGreaterThan(0)
  await expect.poll(() => chapterRepaginationCount(page, 'chapter-3')).toBeGreaterThan(0)

  // Compute + display frames each load their own <link>; count never scales with chapters
  expect(bookCss()).toBe(2)
  expect(componentsCss()).toBe(2)
  expect(pullQuoteCss()).toBe(2)
})
