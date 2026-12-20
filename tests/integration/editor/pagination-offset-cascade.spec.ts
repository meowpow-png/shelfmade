import { expect, test } from './test'
import {
  displayFrameText,
  getOwnPageCount,
  getPageOffset,
  replaceContent,
} from './pagination-helpers'

const LONG_PADDING =
  Array(120).fill('A padding sentence added to force extra pages. ').join('') + 'PaddingTypedEnd'

test('an edit that changes a chapter’s page count shifts every later chapter’s offset by that delta', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')

  await selectChapter('Chapter One')
  await expect.poll(() => getPageOffset(page)).toBe(0)
  const originalCount = await getOwnPageCount(page)

  await selectChapter('Chapter Two')
  await expect.poll(() => getPageOffset(page)).toBe(originalCount)

  // Small edit: no page-count change, so chapter two's offset must stay put
  await selectChapter('Chapter One')
  await replaceContent(page, '# The Harbour at Dawn\n\nA tiny tweak that adds no pages.')
  await expect.poll(() => displayFrameText(page)).toContain('tiny tweak that adds no pages')
  const smallEditCount = await getOwnPageCount(page)

  await selectChapter('Chapter Two')
  await expect.poll(() => getPageOffset(page)).toBe(smallEditCount)

  // Large edit: page count grows, so chapter two's offset must grow by the same delta
  await selectChapter('Chapter One')
  await replaceContent(page, `# The Harbour at Dawn\n\n${LONG_PADDING}`)
  // Unique to the end of the typed text, so this can't pass on an early, still-typing prefix
  await expect.poll(() => displayFrameText(page)).toContain('PaddingTypedEnd')
  const grownCount = await getOwnPageCount(page)
  expect(grownCount).toBeGreaterThan(smallEditCount)

  await selectChapter('Chapter Two')
  await expect.poll(() => getPageOffset(page)).toBe(grownCount)

  // Shrinking back down must shift chapter two's offset back down, not just up
  await selectChapter('Chapter One')
  await replaceContent(page, '# The Harbour at Dawn\n\nBack to something short again.')
  await expect.poll(() => displayFrameText(page)).toContain('Back to something short again')
  const shrunkCount = await getOwnPageCount(page)
  expect(shrunkCount).toBeLessThan(grownCount)

  await selectChapter('Chapter Two')
  await expect.poll(() => getPageOffset(page)).toBe(shrunkCount)
})
