import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test as base } from '@playwright/test'

import { resolveBooks, withOrder } from '@/engine/books'
import { type BookSandbox, chapterPath, createBookSandbox } from '../book-sandbox'

const FIELD_NOTES_FILES = ['chapter-1.mdx', 'chapter-2.mdx', 'chapter-3.mdx'] as const

interface FieldNotesFixture {
  bytes: (file: string) => Buffer
  files: readonly string[]
  load: (backfillOrder?: boolean) => Promise<Awaited<ReturnType<typeof resolveBooks>>[number]>
  orderOf: (file: string) => number
  sandbox: BookSandbox
  setOrder: (file: string, order: number) => void
  source: (file: string) => string
}

export interface FieldNotesFixtures {
  fieldNotes: FieldNotesFixture
}

function clearOrder(sandbox: BookSandbox, file: string) {
  const path = chapterPath(sandbox, 'field-notes', file)
  writeFileSync(path, readFileSync(path, 'utf-8').replace(/^order:.*\n/m, ''))
}

export const test = base.extend<FieldNotesFixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires object destructuring.
  fieldNotes: async ({}, provide) => {
    const sandbox = createBookSandbox()

    // The copied example content is not guaranteed to be order-less or filename-ordered.
    FIELD_NOTES_FILES.forEach((file) => clearOrder(sandbox, file))

    const pathOf = (file: string) => chapterPath(sandbox, 'field-notes', file)
    const source = (file: string) => readFileSync(pathOf(file), 'utf-8')

    try {
      await provide({
        bytes: (file) => readFileSync(pathOf(file)),
        files: FIELD_NOTES_FILES,
        load: async (backfillOrder = true) => {
          const books = await resolveBooks({}, sandbox.root, { backfillOrder })
          return books.find((book) => book.slug === 'field-notes')!
        },
        orderOf: (file) => Number(source(file).match(/^order:\s*(\d+)/m)?.[1]),
        sandbox,
        setOrder: (file, order) => writeFileSync(pathOf(file), withOrder(source(file), order)),
        source,
      })
    } finally {
      sandbox.cleanup()
    }
  },
})

export { expect }
