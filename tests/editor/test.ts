import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test'
import { type ViteDevServer } from 'vite'

import { startViteServer } from '../../src/cli/vite-server'
import {
  acquireBookIntegrationLock,
  createBookSandbox,
  SAMPLE_BOOK,
  type BookSandbox,
} from '../book-sandbox'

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

// Deleting a chapter permanently breaks HMR for that path on whichever server runs it
export function chapterDeletionPort(): number {
  return dedicatedPort()
}

// Its non-pristine baseline must not leak into specs sharing the default server
export function customBaselinePort(): number {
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
      cpSync(pristinePath, actualPath)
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

// A raw unlink can race the next test's navigation before Vite's watcher notices; the delete route avoids that
async function reconcileBook(
  bookSlug: string,
  sandbox: BookSandbox,
  editorBaseURL: string,
  request: APIRequestContext,
) {
  await restoreDir(
    join(SAMPLE_BOOK, 'books', bookSlug),
    join(sandbox.root, 'books', bookSlug),
    async (file) => {
      const chapterMatch = /^content[/\\](chapter-\d+)\.mdx$/.exec(file)
      if (chapterMatch)
        await request.delete(`${editorBaseURL}/books/${bookSlug}/chapters/${chapterMatch[1]}`)
      else rmSync(join(sandbox.root, 'books', bookSlug, file))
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
