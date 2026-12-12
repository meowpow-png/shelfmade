import { expect, test } from './test'
import { chapterRepaginationCount, countRequestsTo, stylesheetLoadedIn } from './pagination-helpers'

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

  // Never one request per chapter; Firefox may join the compute and display frame's requests into one
  expect(bookCss()).toBeLessThanOrEqual(2)
  expect(componentsCss()).toBeLessThanOrEqual(2)
  expect(pullQuoteCss()).toBeLessThanOrEqual(2)

  // Compute + display frames each load their own <link>, independent of how many requests reached the network
  for (const frameUrlPart of ['-preview-frame', '-display-frame']) {
    expect(await stylesheetLoadedIn(page, frameUrlPart, 'book.css')).toBe(true)
    expect(await stylesheetLoadedIn(page, frameUrlPart, 'components.css')).toBe(true)
    expect(await stylesheetLoadedIn(page, frameUrlPart, 'pull-quote.css')).toBe(true)
  }
})
