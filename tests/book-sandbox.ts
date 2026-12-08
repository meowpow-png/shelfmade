import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  watch,
} from 'node:fs'
import { join, resolve } from 'node:path'

import { ORDER_LOCK_RETRY_EVENT, orderLockEvents } from '../src/engine/books'

export const SAMPLE_BOOK = resolve(__dirname, '../examples/sample-book')
const PACKAGE_ROOT = resolve(__dirname, '..')
const BOOK_INTEGRATION_LOCK = 'book-integration'
export const STALE_CHECK_INTERVAL_MS = 1_000

// The holder touches the lock's mtime on this cadence while it's held
const HEARTBEAT_INTERVAL_MS = 1_000
// Missing this many heartbeats in a row means the holder is gone, not just slow
export const STALE_THRESHOLD_MS = HEARTBEAT_INTERVAL_MS * 3

// Must live under the repo root because react/react-dom/etc.
// are hoisted at /workspace/node_modules, and Node's resolution
// only finds them by walking up from a sandbox nested under there
const SANDBOXES_DIR = resolve(__dirname, '.sandboxes')
export const LOCKS_DIR = resolve(SANDBOXES_DIR, '.locks')

export interface BookSandbox {
  root: string
  cleanup: () => void
}

export function createBookSandbox(): BookSandbox {
  mkdirSync(SANDBOXES_DIR, { recursive: true })
  const root = mkdtempSync(join(SANDBOXES_DIR, 'book-'))

  // package.json/tsconfig.json deliberately excluded: WebStorm treats a sandbox with one as its own npm project
  // components/ is optional: only present while the sample book has shared components outside a book dir
  for (const entry of ['books', 'shelfmade.config.ts', 'components']) {
    const source = join(SAMPLE_BOOK, entry)
    if (existsSync(source)) cpSync(source, join(root, entry), { recursive: true })
  }

  // Only "shelfmade" itself needs linking;
  // every other dependency resolves via the repo root
  mkdirSync(join(root, 'node_modules'))
  symlinkSync(PACKAGE_ROOT, join(root, 'node_modules', 'shelfmade'), 'dir')

  return {
    root,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

export function chapterPath(sandbox: BookSandbox, bookSlug: string, chapterFile: string): string {
  return join(sandbox.root, 'books', bookSlug, 'content', chapterFile)
}

// Resolves once withOrderLock hits a held lock for this contentDir and is about to retry
export function waitForOrderLockRetry(contentDir: string): Promise<void> {
  return new Promise((resolveRetry) => {
    const onRetry = (retriedDir: string) => {
      if (retriedDir !== contentDir) return
      orderLockEvents.off(ORDER_LOCK_RETRY_EVENT, onRetry)
      resolveRetry()
    }
    orderLockEvents.on(ORDER_LOCK_RETRY_EVENT, onRetry)
  })
}

// Resolves on the next rename event for `name` under LOCKS_DIR, or after
// STALE_CHECK_INTERVAL_MS, whichever comes first
function waitForLockRelease(name: string): Promise<void> {
  return new Promise((resolveWait) => {
    let watcher: ReturnType<typeof watch> | undefined
    const timer = setTimeout(() => {
      watcher?.close()
      resolveWait()
    }, STALE_CHECK_INTERVAL_MS)

    try {
      watcher = watch(LOCKS_DIR, (_event, filename) => {
        if (filename !== name) return
        clearTimeout(timer)
        watcher?.close()
        resolveWait()
      })
    } catch {
      // LOCKS_DIR missing - the backstop timer will still resolve us
    }
  })
}

// Cross-process mutex via atomic mkdir
export async function acquireLock(
  name: string,
  timeoutMs = 120_000,
  heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
): Promise<() => void> {
  mkdirSync(LOCKS_DIR, { recursive: true })
  const lockPath = join(LOCKS_DIR, name)
  const start = Date.now()

  while (true) {
    try {
      mkdirSync(lockPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error

      // Reclaim a lock whose holder stopped heartbeating, rather than waiting out the full timeout
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > STALE_THRESHOLD_MS)
          rmSync(lockPath, { recursive: true })
      } catch {
        // Lock was removed concurrently - fine, just retry
      }

      if (Date.now() - start > timeoutMs) throw new Error(`Timed out acquiring lock: ${name}`)
      await waitForLockRelease(name)
      continue
    }

    // unref so a missed release can't itself keep the process alive
    const heartbeat = setInterval(() => {
      try {
        const now = new Date()
        utimesSync(lockPath, now, now)
      } catch {
        // release() already removed this directory
      }
    }, heartbeatIntervalMs).unref()

    return () => {
      clearInterval(heartbeat)
      rmSync(lockPath, { recursive: true, force: true })
    }
  }
}

export function acquireBookIntegrationLock(): Promise<() => void> {
  return acquireLock(BOOK_INTEGRATION_LOCK)
}
