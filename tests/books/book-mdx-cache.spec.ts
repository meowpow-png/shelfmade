import { readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { pruneMdxCache, readMdx } from '../../src/engine/mdx'
import { chapterPath } from '../book-sandbox'
import { expect, test } from './test'

test('rereading an unchanged chapter returns the cached compile, not a fresh one', async ({
  fieldNotes,
}) => {
  const path = chapterPath(fieldNotes.sandbox, 'field-notes', 'chapter-1.mdx')

  const first = readMdx(path)
  const second = readMdx(path)

  expect(second.default).toBe(first.default)
})

test('editing a chapter invalidates its cached compile', async ({ fieldNotes }) => {
  const path = chapterPath(fieldNotes.sandbox, 'field-notes', 'chapter-1.mdx')

  const before = readMdx(path)
  writeFileSync(path, `${readFileSync(path, 'utf-8')}\n\nAn appended paragraph.`)
  const after = readMdx(path)

  expect(after.default).not.toBe(before.default)
})

test('pruning a path not in the current set forces recompilation even if content is unchanged', async ({
  fieldNotes,
}) => {
  const path = chapterPath(fieldNotes.sandbox, 'field-notes', 'chapter-1.mdx')
  const contentDir = dirname(path)

  const before = readMdx(path)
  pruneMdxCache(contentDir, new Set())
  const after = readMdx(path)

  expect(after.default).not.toBe(before.default)
})

test('pruning does not affect chapters still present in the current set', async ({
  fieldNotes,
}) => {
  const path1 = chapterPath(fieldNotes.sandbox, 'field-notes', 'chapter-1.mdx')
  const path2 = chapterPath(fieldNotes.sandbox, 'field-notes', 'chapter-2.mdx')
  const contentDir = dirname(path1)

  const before = readMdx(path2)
  readMdx(path1)
  pruneMdxCache(contentDir, new Set([path2]))
  const after = readMdx(path2)

  expect(after.default).toBe(before.default)
})
