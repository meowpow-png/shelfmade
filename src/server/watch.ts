import { basename, extname, resolve } from 'node:path'
import { type ViteDevServer } from 'vite'

import { linkedStylesheets } from '@/engine/assets'
import { resolveBooksViaVite } from '@/engine/books'
import { PACKAGE_ROOT } from '@/package-root'
import { broadcastLiveEvent } from '@/server/live-socket'

const SRC_DIR = resolve(PACKAGE_ROOT, 'src')

// Swallows chokidar's own unlink once deleteChapter has already front-run that path
export const suppressedUnlinks = new WeakMap<ViteDevServer, Set<string>>()

export function installUnlinkSuppression(server: ViteDevServer) {
  const suppressed = new Set<string>()
  suppressedUnlinks.set(server, suppressed)
  const realEmit = server.watcher.emit.bind(server.watcher)
  server.watcher.emit = ((event: string, ...args: unknown[]) => {
    if (event === 'unlink' && suppressed.delete(args[0] as string)) return true
    return realEmit(event, ...args)
  }) as typeof server.watcher.emit
}

// Collapses a burst of fs events from one save (e.g. an editor's atomic write) into one reload
export const RUNTIME_ASSET_RELOAD_DEBOUNCE_MS = 100

// Derived from book.html/index.html's own <link> tags so it can't drift from them
export const CHROME_CSS_FILES = new Set([
  ...linkedStylesheets(resolve(SRC_DIR, 'client/book.html')),
  ...linkedStylesheets(resolve(SRC_DIR, 'client/index.html')),
])

// Watches runtimeDir manually since shelfmade/:assetPath sits outside Vite's module graph
export function installRuntimeAssetReload(server: ViteDevServer, runtimeDir: string) {
  server.watcher.add(runtimeDir)

  let pending: NodeJS.Timeout | undefined
  const pendingChromeCss = new Map<string, NodeJS.Timeout>()

  server.watcher.on('all', (_event, path) => {
    const resolved = resolve(path)
    if (!resolved.startsWith(runtimeDir)) return

    const file = basename(resolved)
    if (CHROME_CSS_FILES.has(file)) {
      clearTimeout(pendingChromeCss.get(file))
      pendingChromeCss.set(
        file,
        setTimeout(() => {
          pendingChromeCss.delete(file)
          server.ws.send({ type: 'custom', event: 'shelfmade:runtime-css-changed', data: { file } })
        }, RUNTIME_ASSET_RELOAD_DEBOUNCE_MS),
      )
      return
    }

    clearTimeout(pending)
    pending = setTimeout(
      () => server.ws.send({ type: 'full-reload' }),
      RUNTIME_ASSET_RELOAD_DEBOUNCE_MS,
    )
  })
}

// Collapses a burst of fs events from one save into one notification per book
const BOOK_STYLESHEET_RELOAD_DEBOUNCE_MS = 100

// Book CSS bypasses Vite's module graph; covers both a book's own dir and its component CSS
export async function installBookStylesheetReload(server: ViteDevServer, root: string) {
  const booksDir = resolve(root, 'books')
  server.watcher.add(booksDir)

  // A componentCss path can be shared (e.g. root-level css), so it may notify more than one slug
  const slugsByComponentCssPath = new Map<string, Set<string>>()
  for (const book of await resolveBooksViaVite(server, root)) {
    for (const cssPath of book.componentCss) {
      const resolved = resolve(cssPath)
      server.watcher.add(resolved)
      const slugs = slugsByComponentCssPath.get(resolved) ?? new Set<string>()
      slugs.add(book.slug)
      slugsByComponentCssPath.set(resolved, slugs)
    }
  }

  const pending = new Map<string, NodeJS.Timeout>()
  const notify = (slug: string) => {
    clearTimeout(pending.get(slug))
    pending.set(
      slug,
      setTimeout(() => {
        pending.delete(slug)
        server.ws.send({ type: 'custom', event: 'shelfmade:book-css-changed', data: { slug } })
      }, BOOK_STYLESHEET_RELOAD_DEBOUNCE_MS),
    )
  }

  server.watcher.on('all', (_event, path) => {
    const resolved = resolve(path)
    if (resolved.startsWith(booksDir) && extname(resolved) === '.css') {
      const slug = resolved.slice(booksDir.length + 1).split(/[/\\]/)[0]
      if (slug) notify(slug)
      return
    }

    slugsByComponentCssPath.get(resolved)?.forEach(notify)
  })
}

// Collapses a burst of fs events from one save into one notification per book
const CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS = 100

// Lets a pre-built bundle without Vite's HMR client resync external edits the same way dev does
export function installChapterContentReload(server: ViteDevServer, root: string) {
  const booksDir = resolve(root, 'books')
  server.watcher.add(booksDir)

  const pending = new Map<string, NodeJS.Timeout>()

  server.watcher.on('all', (_event, path) => {
    const resolved = resolve(path)
    if (!resolved.startsWith(booksDir) || extname(resolved) !== '.mdx') return

    const slug = resolved.slice(booksDir.length + 1).split(/[/\\]/)[0]
    if (!slug) return

    clearTimeout(pending.get(slug))
    pending.set(
      slug,
      setTimeout(() => {
        pending.delete(slug)
        broadcastLiveEvent(server, 'shelfmade:chapter-changed', { slug })
      }, CHAPTER_CONTENT_RELOAD_DEBOUNCE_MS),
    )
  })
}
