import { readFileSync, writeFileSync } from 'node:fs'

import { chapterPath } from '../../book-sandbox'
import { expect, test } from './test'
import {
  displayFrameText,
  holdBackgroundPaginationFetch,
  holdChaptersFetch,
} from './pagination-helpers'

test('switching to an already-cached chapter is not blocked behind an unrelated in-flight compute pass', async ({
  openBook,
  page,
  selectChapter,
}) => {
  await openBook('field-notes')

  // Warms every chapter's cache entry so the switch below is a pure cache hit
  await selectChapter('Chapter Two')
  await selectChapter('Chapter Three')
  await selectChapter('Chapter One')
  await expect.poll(() => displayFrameText(page)).toMatch(/the harbour at dawn/i)

  const backgroundFetch = await holdBackgroundPaginationFetch(page)

  await page.getByRole('button', { name: 'Add chapter' }).click()
  await expect.poll(backgroundFetch.wasSeen).toBe(true)

  // Chapter Two is already cached, so this switch must not wait on the held background pass
  await selectChapter('Chapter Two')
  await expect.poll(() => displayFrameText(page)).toMatch(/weather and the town/i)

  backgroundFetch.release()
  // The held background pass still finishes its own caching, unaffected by the switch jumping ahead of it
  await selectChapter('Untitled chapter')
  await expect.poll(() => displayFrameText(page)).not.toMatch(/weather and the town/i)
})

test('switching to an already-cached chapter is not blocked behind the clean-buffer fallback fetch for an unrelated edit', async ({
  openBook,
  page,
  sandbox,
  selectChapter,
}) => {
  await openBook('field-notes')

  const chaptersFetch = await holdChaptersFetch(page, 'field-notes')

  const chapterFile = chapterPath(sandbox, 'field-notes', 'chapter-2.mdx')
  const original = readFileSync(chapterFile, 'utf-8')
  writeFileSync(chapterFile, `${original}\nUnrelatedExternalEdit\n`)

  await expect.poll(chaptersFetch.wasSeen).toBe(true)

  // Chapter Three is already cached, so this switch must not wait on the held fallback fetch
  await selectChapter('Chapter Three')
  await expect.poll(() => displayFrameText(page)).toMatch(/the lighthouse keeper's garden/i)

  chaptersFetch.release()
})
