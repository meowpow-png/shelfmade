import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test as base, type APIResponse } from '@playwright/test'

import { startViteServer } from '../../src/cli/vite-server'
import { resolveBooks, withOrder } from '../../src/engine/books'
import {
  acquireBookIntegrationLock,
  chapterPath,
  createBookSandbox,
  type BookSandbox,
} from '../book-sandbox'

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

interface BookOrderServerFixture {
  baseURL: string
  reorder: (chapterSlug: string, order: number) => Promise<APIResponse>
}

interface BookCreateServerFixture {
  baseURL: string
  create: (title: string) => Promise<APIResponse>
  sandbox: BookSandbox
}

interface BooksPageServerFixture {
  baseURL: string
  delete: (slug: string) => Promise<APIResponse>
  rename: (slug: string, title: string) => Promise<APIResponse>
  sandbox: BookSandbox
}

interface BookPreviewServerFixture {
  baseURL: string
  preview: (bookSlug: string, chapterSlug: string, content: string) => Promise<APIResponse>
  sandbox: BookSandbox
}

interface BookStylesheetServerFixture {
  baseURL: string
  sandbox: BookSandbox
}

type OpenBooksPage = () => Promise<void>

interface BookFixtures {
  bookCreateServer: BookCreateServerFixture
  bookPreviewServer: BookPreviewServerFixture
  bookStylesheetServer: BookStylesheetServerFixture
  booksPageServer: BooksPageServerFixture
  bookOrderServer: BookOrderServerFixture
  fieldNotes: FieldNotesFixture
  openBooksPage: OpenBooksPage
}

function clearOrder(sandbox: BookSandbox, file: string) {
  const path = chapterPath(sandbox, 'field-notes', file)
  writeFileSync(path, readFileSync(path, 'utf-8').replace(/^order:.*\n/m, ''))
}

export const test = base.extend<BookFixtures>({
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
  bookOrderServer: [
    async ({ fieldNotes, request }, provide, testInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const port = 8899 + testInfo.workerIndex

      try {
        const server = await startViteServer(fieldNotes.sandbox.root, port)
        const baseURL = `http://127.0.0.1:${port}`

        // Warm eager backfill so assertions measure only the reorder's writes.
        await request.get(`${baseURL}/field-notes-chapters`)

        try {
          await provide({
            baseURL,
            reorder: (chapterSlug, order) =>
              request.put(`${baseURL}/books/field-notes/chapters/${chapterSlug}/order`, {
                data: String(order),
              }),
          })
        } finally {
          await server.close()
        }
      } finally {
        releaseLock()
      }
    },
    { timeout: 180_000 },
  ],
  bookCreateServer: [
    async ({ request }, provide, testInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()
      const port = 8999 + testInfo.workerIndex

      try {
        const server = await startViteServer(sandbox.root, port)
        const baseURL = `http://127.0.0.1:${port}`

        try {
          await provide({
            baseURL,
            create: (title) => request.post(`${baseURL}/books`, { data: title }),
            sandbox,
          })
        } finally {
          await server.close()
        }
      } finally {
        sandbox.cleanup()
        releaseLock()
      }
    },
    { timeout: 180_000 },
  ],
  bookPreviewServer: [
    async ({ request }, provide, testInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()
      const port = 9299 + testInfo.workerIndex

      try {
        const server = await startViteServer(sandbox.root, port)
        const baseURL = `http://127.0.0.1:${port}`

        try {
          await provide({
            baseURL,
            preview: (bookSlug, chapterSlug, content) =>
              request.post(`${baseURL}/books/${bookSlug}/chapters/${chapterSlug}/preview`, {
                data: content,
              }),
            sandbox,
          })
        } finally {
          await server.close()
        }
      } finally {
        sandbox.cleanup()
        releaseLock()
      }
    },
    { timeout: 180_000 },
  ],
  bookStylesheetServer: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires object destructuring.
    async ({}, provide, testInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()
      const port = 9399 + testInfo.workerIndex

      try {
        const server = await startViteServer(sandbox.root, port)
        const baseURL = `http://127.0.0.1:${port}`

        try {
          await provide({ baseURL, sandbox })
        } finally {
          await server.close()
        }
      } finally {
        sandbox.cleanup()
        releaseLock()
      }
    },
    { timeout: 180_000 },
  ],
  booksPageServer: [
    async ({ page, request }, provide, testInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()
      const port = 9199 + testInfo.workerIndex

      try {
        const server = await startViteServer(sandbox.root, port)
        const baseURL = `http://127.0.0.1:${port}`

        try {
          await provide({
            baseURL,
            delete: (slug) => request.delete(`${baseURL}/books/${slug}`),
            rename: (slug, title) => request.put(`${baseURL}/books/${slug}/title`, { data: title }),
            sandbox,
          })
        } finally {
          // Navigate away first so the page's HMR client can't
          // trigger a reload request against the server while it's closing
          await page.goto('about:blank')
          await server.close()
        }
      } finally {
        sandbox.cleanup()
        releaseLock()
      }
    },
    { timeout: 180_000 },
  ],
  openBooksPage: async ({ booksPageServer, page }, provide) => {
    await provide(async () => {
      await page.goto(`${booksPageServer.baseURL}/`)
    })
  },
})

export { expect }
