import { readFileSync } from 'node:fs'

import { chapterPath } from '../../book-sandbox'
import { expect, test } from '../test'

test(
  'a known chapter renders the submitted content, not the chapter on disk',
  { tag: '@no-browser' },
  async ({ bookPreviewServer }) => {
    const response = await bookPreviewServer.preview(
      'field-notes',
      'chapter-1',
      'A marker paragraph that only exists in this request.',
    )

    expect(response.status()).toBe(200)
    expect(await response.text()).toContain('A marker paragraph that only exists in this request.')
  },
)

test(
  'previewing a chapter never writes the submitted content to disk',
  { tag: '@no-browser' },
  async ({ bookPreviewServer }) => {
    const chapterFile = chapterPath(bookPreviewServer.sandbox, 'field-notes', 'chapter-1.mdx')
    const before = readFileSync(chapterFile, 'utf-8')

    const response = await bookPreviewServer.preview(
      'field-notes',
      'chapter-1',
      'Content that must stay request-only.',
    )

    expect(response.status()).toBe(200)
    expect(readFileSync(chapterFile, 'utf-8')).toBe(before)
  },
)

test('an unknown book slug 404s', { tag: '@no-browser' }, async ({ bookPreviewServer }) => {
  const response = await bookPreviewServer.preview('no-such-book', 'chapter-1', 'content')

  expect(response.status()).toBe(404)
})
