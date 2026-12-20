import { type Page } from '@playwright/test'

function displayFrame(page: Page) {
  return page.frames().find((candidate) => candidate.url().includes('-display-frame'))!
}

// Strips zero-width hyphenation markers pagedjs inserts between letters, which break toContain()/toMatch()
export function displayFrameText(page: Page): Promise<string> {
  return displayFrame(page)
    .locator('body')
    .innerText()
    .then((text) => text.replace(/[\u200b\u2060]/g, ''))
}

// The counter-reset string book-page.tsx's withPageOffset/propagateAllOffsets patches
async function pagesStyle(page: Page): Promise<string> {
  return (await displayFrame(page).locator('.pagedjs_pages').getAttribute('style')) ?? ''
}

export async function getPageOffset(page: Page): Promise<number> {
  const match = (await pagesStyle(page)).match(/\bpage (-?\d+)/)
  return match ? Number(match[1]) : NaN
}

export async function getOwnPageCount(page: Page): Promise<number> {
  const match = (await pagesStyle(page)).match(/--pagedjs-page-count:\s*(\d+)/)
  return match ? Number(match[1]) : NaN
}

// Counts cacheChapterPagination() writes for a slug, an event to wait on instead of display text
export function chapterRepaginationCount(page: Page, slug: string): Promise<number> {
  return page.evaluate((s) => window.__SHELFMADE_CHAPTER_REPAGINATIONS__?.[s] ?? 0, slug)
}

// Replaces the whole chapter body, unlike typeInContent's prepend, so edits are mutually exclusive
export async function replaceContent(page: Page, text: string) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Control+Shift+End')
  await page.keyboard.type(text)
}

// Holds the new chapter's background-pagination fetch, since queueComputeWork serializes passes behind it
export async function holdBackgroundPaginationFetch(page: Page) {
  let releaseBackgroundFetch!: () => void
  const backgroundFetchHeld = new Promise<void>((resolve) => {
    releaseBackgroundFetch = resolve
  })
  let backgroundFetchSeen = false
  await page.route('**/field-notes-preview-body', async (route) => {
    backgroundFetchSeen = true
    await backgroundFetchHeld
    await route.continue()
  })

  return {
    release: () => releaseBackgroundFetch(),
    wasSeen: () => backgroundFetchSeen,
  }
}

// Counts requests whose URL matches pattern, from the moment this is called
export function countRequestsTo(page: Page, pattern: RegExp): () => number {
  let count = 0
  page.on('request', (request) => {
    if (pattern.test(request.url())) count += 1
  })
  return () => count
}

// Checks CSSOM directly, since Firefox can join a second concurrent identical-URL request onto the first without ever emitting its own request event
export async function stylesheetLoadedIn(
  page: Page,
  frameUrlPart: string,
  hrefSubstring: string,
): Promise<boolean> {
  const frame = page.frames().find((candidate) => candidate.url().includes(frameUrlPart))!
  return frame.evaluate(
    (substring) =>
      Array.from(document.styleSheets).some((sheet) => (sheet.href ?? '').includes(substring)),
    hrefSubstring,
  )
}

// Holds the chapters refetch the clean-buffer fallback issues, so a test can land a switch while it's still in flight
export async function holdChaptersFetch(page: Page, bookSlug: string) {
  let releaseChaptersFetch!: () => void
  const chaptersFetchHeld = new Promise<void>((resolve) => {
    releaseChaptersFetch = resolve
  })
  let chaptersFetchSeen = false
  await page.route(`**/${bookSlug}-chapters`, async (route) => {
    chaptersFetchSeen = true
    await chaptersFetchHeld
    await route.continue()
  })

  return {
    release: () => releaseChaptersFetch(),
    wasSeen: () => chaptersFetchSeen,
  }
}

// Holds a live chapter edit's own preview fetch, so a test can force it to queue behind other compute work deterministically
export async function holdOwnPreviewFetch(page: Page) {
  let releasePreviewFetch!: () => void
  const previewFetchHeld = new Promise<void>((resolve) => {
    releasePreviewFetch = resolve
  })
  let previewFetchSeen = false
  await page.route('**/chapters/*/preview', async (route) => {
    previewFetchSeen = true
    await previewFetchHeld
    await route.continue()
  })

  return {
    release: () => releasePreviewFetch(),
    wasSeen: () => previewFetchSeen,
  }
}
