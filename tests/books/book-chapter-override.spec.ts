import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

import { resolveBooks } from '../../src/engine/books'
import { chapterPath, createBookSandbox } from '../book-sandbox'

test('a chapter override replaces only that chapter, leaving siblings and disk untouched', async () => {
  const sandbox = createBookSandbox()

  try {
    const overrideSource = '---\ntitle: "Overridden Title"\n---\n\nOverridden body text.\n'

    const books = await resolveBooks({}, sandbox.root, {
      chapterOverride: {
        bookSlug: 'field-notes',
        chapterSlug: 'chapter-1',
        content: overrideSource,
      },
    })
    const book = books.find((candidate) => candidate.slug === 'field-notes')!

    const overridden = book.chapters.find((chapter) => chapter.slug === 'chapter-1')!
    expect(overridden.content).toBe(overrideSource)
    expect(overridden.title).toBe('Overridden Title')

    const chapterTwoOnDisk = readFileSync(
      chapterPath(sandbox, 'field-notes', 'chapter-2.mdx'),
      'utf-8',
    )
    expect(book.chapters.find((chapter) => chapter.slug === 'chapter-2')!.content).toBe(
      chapterTwoOnDisk,
    )

    // The override is in-memory only - it must never be written back to the source file
    expect(readFileSync(chapterPath(sandbox, 'field-notes', 'chapter-1.mdx'), 'utf-8')).not.toBe(
      overrideSource,
    )
  } finally {
    sandbox.cleanup()
  }
})

test('a chapter override is scoped to its own book, not any chapter sharing the same slug', async () => {
  const sandbox = createBookSandbox()

  try {
    const copycatContentDir = join(sandbox.root, 'books', 'copycat', 'content')
    mkdirSync(copycatContentDir, { recursive: true })
    writeFileSync(join(copycatContentDir, 'chapter-1.mdx'), 'Copycat original body.\n')

    const overrideSource = 'Overridden body meant for field-notes only.\n'
    const books = await resolveBooks({}, sandbox.root, {
      chapterOverride: {
        bookSlug: 'field-notes',
        chapterSlug: 'chapter-1',
        content: overrideSource,
      },
    })

    const fieldNotes = books.find((candidate) => candidate.slug === 'field-notes')!
    const copycat = books.find((candidate) => candidate.slug === 'copycat')!

    expect(fieldNotes.chapters.find((chapter) => chapter.slug === 'chapter-1')!.content).toBe(
      overrideSource,
    )
    expect(copycat.chapters.find((chapter) => chapter.slug === 'chapter-1')!.content).toBe(
      'Copycat original body.\n',
    )
  } finally {
    sandbox.cleanup()
  }
})
