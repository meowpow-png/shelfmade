import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test as base,
} from '@playwright/test'
import { type ViteDevServer } from 'vite'

import { startViteServer } from '@/server/vite-server'
import {
  acquireBookIntegrationLock,
  type BookSandbox,
  createBookSandbox,
  SAMPLE_BOOK,
} from '../../book-sandbox'

interface EditorServerOptions {
  portBase: number
  prepareSandbox?: (sandbox: BookSandbox) => void
  // Overrides the watched runtime directory, so a test avoids the package's real dist/runtime
  runtimeDir?: (sandbox: BookSandbox) => string
}

interface EditorServer {
  baseURL: string
  sandbox: BookSandbox
  server: ViteDevServer
}

let nextDedicatedPort = 8200

// Each dedicated server needs a port distinct from the shared default and from every other dedicated server
function dedicatedPort(): number {
  return (nextDedicatedPort += 1)
}

// Its non-pristine baseline must not leak into specs sharing the default server
export function prepareSandboxPort(): number {
  return dedicatedPort()
}

// Its custom runtimeDir changes what the server itself watches
export function runtimeOverridePort(): number {
  return dedicatedPort()
}

type OpenBook = (slug: string) => Promise<void>
type Chapter = (title: string) => Locator
type SelectChapter = (title: string) => Promise<void>
type TypeInContent = (scope: Locator | Page, text: string) => Promise<void>

interface EditorFixtures {
  chapter: Chapter
  openBook: OpenBook
  resetSandbox: void
  selectChapter: SelectChapter
  typeInContent: TypeInContent
}

function listFiles(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    return entry.isDirectory() ? listFiles(full, base) : [relative(base, full)]
  })
}

// Restores modified/missing files from pristine, and removes extras via onExtra (default: raw delete)
async function restoreDir(
  pristineDir: string,
  actualDir: string,
  onExtra: (file: string) => void | Promise<void> = (file) => rmSync(join(actualDir, file)),
  // A raw cpSync can race the next test's navigation before Vite's watcher notices; mirrors onExtra's route-based avoidance
  onMismatch: (file: string) => void | Promise<void> = (file) =>
    cpSync(join(pristineDir, file), join(actualDir, file)),
) {
  const pristineFiles = new Set(listFiles(pristineDir))
  const actualFiles = listFiles(actualDir)

  for (const file of actualFiles) {
    if (!pristineFiles.has(file)) await onExtra(file)
  }

  for (const file of pristineFiles) {
    const pristinePath = join(pristineDir, file)
    const actualPath = join(actualDir, file)
    if (!existsSync(actualPath) || !readFileSync(actualPath).equals(readFileSync(pristinePath)))
      await onMismatch(file)
  }

  // Confirms onExtra and the restore above actually landed, rather than trusting them silently
  const stillExtra = listFiles(actualDir).filter((file) => !pristineFiles.has(file))
  const stillMismatched = [...pristineFiles].filter((file) => {
    const actualPath = join(actualDir, file)
    return (
      !existsSync(actualPath) ||
      !readFileSync(actualPath).equals(readFileSync(join(pristineDir, file)))
    )
  })
  if (stillExtra.length > 0 || stillMismatched.length > 0) {
    throw new Error(
      `Failed to reconcile ${actualDir} with pristine: extra=${JSON.stringify(stillExtra)} mismatched=${JSON.stringify(stillMismatched)}`,
    )
  }
}

// Books opened since the last reset; only these could have been left dirty by the previous test
const touchedBooks = new Set<string>()

// A raw unlink/write can race the next test's navigation before Vite's watcher notices; the save/delete routes avoid that
async function reconcileBook(
  bookSlug: string,
  sandbox: BookSandbox,
  editorBaseURL: string,
  request: APIRequestContext,
) {
  const bookDir = join(sandbox.root, 'books', bookSlug)
  await restoreDir(
    join(SAMPLE_BOOK, 'books', bookSlug),
    bookDir,
    async (file) => {
      const chapterMatch = /^content[/\\](chapter-\d+)\.mdx$/.exec(file)
      if (chapterMatch)
        await request.delete(`${editorBaseURL}/books/${bookSlug}/chapters/${chapterMatch[1]}`)
      else rmSync(join(bookDir, file))
    },
    async (file) => {
      const actualPath = join(bookDir, file)
      const chapterMatch = /^content[/\\](chapter-\d+)\.mdx$/.exec(file)
      // The save route can only rewrite an existing file; a deleted one needs a plain recreate
      if (chapterMatch && existsSync(actualPath)) {
        const pristineContent = readFileSync(join(SAMPLE_BOOK, 'books', bookSlug, file), 'utf-8')
        await request.put(`${editorBaseURL}/books/${bookSlug}/chapters/${chapterMatch[1]}`, {
          data: pristineContent,
        })
      } else cpSync(join(SAMPLE_BOOK, 'books', bookSlug, file), actualPath)
    },
  )
}

interface EditorWorkerFixtures {
  editorBaseURL: string
  editorServer: EditorServer
  editorServerOptions: EditorServerOptions
  sandbox: BookSandbox
}

export const test = base.extend<EditorFixtures, EditorWorkerFixtures>({
  editorServerOptions: [{ portBase: 8199 }, { option: true, scope: 'worker' }],
  editorServer: [
    async ({ editorServerOptions }, provide, workerInfo) => {
      const releaseLock = await acquireBookIntegrationLock()
      const sandbox = createBookSandbox()

      try {
        editorServerOptions.prepareSandbox?.(sandbox)
        // Worker-indexed ports remain unique if locking is relaxed later.
        const port = editorServerOptions.portBase + workerInfo.workerIndex
        const server = await startViteServer(
          sandbox.root,
          port,
          editorServerOptions.runtimeDir?.(sandbox),
        )

        try {
          await provide({ baseURL: `http://127.0.0.1:${port}`, sandbox, server })
        } finally {
          await server.close()
        }
      } finally {
        sandbox.cleanup()
        releaseLock()
      }
    },
    { scope: 'worker', timeout: 180_000 },
  ],
  editorBaseURL: [
    async ({ editorServer }, provide) => provide(editorServer.baseURL),
    { scope: 'worker' },
  ],
  sandbox: [
    async ({ editorServer }, provide) => provide(editorServer.sandbox),
    { scope: 'worker' },
  ],
  resetSandbox: [
    async ({ editorBaseURL, editorServerOptions, request, sandbox }, provide) => {
      // Files with their own prepareSandbox manage their own non-pristine baseline
      if (!editorServerOptions.prepareSandbox) {
        // Only the books the previous test actually opened could have been left dirty
        for (const bookSlug of touchedBooks)
          await reconcileBook(bookSlug, sandbox, editorBaseURL, request)
        touchedBooks.clear()
        await restoreDir(join(SAMPLE_BOOK, 'components'), join(sandbox.root, 'components'))
      }
      await provide()
    },
    { auto: true },
  ],
  openBook: async ({ editorBaseURL, page }, provide) => {
    await provide(async (slug) => {
      touchedBooks.add(slug)
      await page.goto(`${editorBaseURL}/${slug}.html`)
      await page.waitForFunction(
        () => document.getElementById('book-root')?.style.visibility === '',
      )
    })
  },
  chapter: async ({ page }, provide) => {
    // Only the selected chapter is mounted, so its title identifies the current wrapper.
    await provide((title) =>
      page
        .locator('.editor-chapter-wrapper')
        .filter({ has: page.locator('.editor-chapter-title', { hasText: title }) }),
    )
  },
  selectChapter: async ({ chapter, page }, provide) => {
    await provide(async (title) => {
      await page.getByRole('button', { name: title, exact: true }).click()
      await expect(chapter(title)).toBeVisible()
    })
  },
  typeInContent: async ({ page }, provide) => {
    await provide(async (scope, text) => {
      await scope.locator('.cm-content').click()
      // Click position is unreliable and can land mid-tag;
      // Control+Home forces a safe insertion point.
      await page.keyboard.press('Control+Home')
      await page.keyboard.type(text)
    })
  },
})

export { expect }
