import { type APIResponse, expect } from '@playwright/test'

import { startViteServer } from '@/server/vite-server'
import { acquireBookIntegrationLock, type BookSandbox, createBookSandbox } from '../book-sandbox'
import { test as base } from '../unit/test'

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

interface BookLiveSocketServerFixture {
  baseURL: string
  sandbox: BookSandbox
}

type OpenBooksPage = () => Promise<void>

interface BookFixtures {
  bookCreateServer: BookCreateServerFixture
  bookLiveSocketServer: BookLiveSocketServerFixture
  bookPreviewServer: BookPreviewServerFixture
  bookStylesheetServer: BookStylesheetServerFixture
  booksPageServer: BooksPageServerFixture
  bookOrderServer: BookOrderServerFixture
  openBooksPage: OpenBooksPage
}

export const test = base.extend<BookFixtures>({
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
  bookLiveSocketServer: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires object destructuring.
    async ({}, provide, testInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()
      const port = 9499 + testInfo.workerIndex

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
