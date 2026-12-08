import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, extname, join, resolve } from 'node:path'
import mdx from '@mdx-js/rollup'
import react from '@vitejs/plugin-react'
import createDebug from 'debug'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'
import { createServer, type Plugin, type ViteDevServer } from 'vite'

import {
  readBookData,
  resolveBooksViaVite,
  withOrder,
  withOrderLock,
  withTitle,
  writeBookData,
  type ChapterOverride,
} from '@/engine/books'
import { renderDocument, renderTopbar } from '@/engine/document'
import { PAGED_POLYFILL, RUNTIME_DIR } from '@/engine/render'

// src/ next to dist/ when built, or this package's own src/ in dev
const SRC_DIR = resolve(__dirname, '../../src')
const PACKAGE_ROOT = resolve(__dirname, '../..')

const debug = createDebug('shelfmade:preview-perf')

// Collapses a burst of module-invalidation events
// into one remount; only matters for external edits
export const PREVIEW_REMOUNT_DEBOUNCE_MS = 200

// Outlasts a save's own HMR echo, which reserves its sequence too late to compare fairly
export const HMR_REMOUNT_SUPPRESS_WINDOW_MS = 1000

// Batches keystrokes before saving to disk; not book-project configurable
export const EDITOR_SAVE_DEBOUNCE_MS = 200

// Batches keystrokes before pushing to the preview; not book-project configurable
// Floor is ~50ms: pushPreview responses aren't sequenced,
// so lower risks resolving out of order
const EDITOR_PREVIEW_DEBOUNCE_MS = 50

// Swallows chokidar's own unlink once
// deleteChapter has already front-run it for that path
const suppressedUnlinks = new WeakMap<ViteDevServer, Set<string>>()

function installUnlinkSuppression(server: ViteDevServer) {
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

// Outside Vite's module graph (shelfmade/:assetPath), so it never auto-reloads these
// runtimeDir is overridden only in tests, to avoid watching the real dist/runtime
function installRuntimeAssetReload(server: ViteDevServer, runtimeDir: string) {
  server.watcher.add(runtimeDir)

  let pending: NodeJS.Timeout | undefined
  server.watcher.on('all', (_event, path) => {
    if (!resolve(path).startsWith(runtimeDir)) return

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
async function installBookStylesheetReload(server: ViteDevServer, root: string) {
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

// Served as-is, bypassing Vite's transform pipeline
const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

// Runs before Vite's static/transform middleware (via configureServer).
// pagedjs's Polisher re-fetches book stylesheets via a plain XHR (no Accept:
// text/css), so Vite would otherwise serve them as JS modules. Scoped to
// .css only - other book assets still need Vite's transform
function shelfmadeBookStylesheets(root: string): Plugin {
  return {
    name: 'shelfmade-book-stylesheets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.method !== 'GET') {
          next()
          return
        }

        const bookMatch = /^\/books\/([^/]+)\/(.+\.css)$/.exec(request.url ?? '')
        if (bookMatch) {
          const [, slug, assetPath] = bookMatch
          serveBookAsset(server, root, slug!, assetPath!, response, next).catch((error: unknown) =>
            next(error instanceof Error ? error : new Error(String(error))),
          )
          return
        }

        // Same JS-wrapping problem, for component CSS served via Vite's own /@fs/ passthrough
        const fsMatch = /^\/@fs\/(.+\.css)$/.exec(request.url ?? '')
        if (fsMatch) {
          serveFile(`/${fsMatch[1]}`, response, next)
          return
        }

        next()
      })
    },
  }
}

export async function startViteServer(
  root: string,
  port: number,
  runtimeDir: string = RUNTIME_DIR,
): Promise<ViteDevServer> {
  const server = await createServer({
    root,
    // No index.html/SPA entry yet; routes are added below
    appType: 'custom',
    server: { port, host: '127.0.0.1', strictPort: true, fs: { allow: [root, PACKAGE_ROOT] } },
    resolve: { alias: { '@': SRC_DIR } },
    // shelfmade is file:-linked; treat it as a normal dependency, not local source
    ssr: { external: ['shelfmade'] },
    // Same linked-package issue for the browser: forces pre-bundling so
    // shelfmade's CJS named exports resolve
    optimizeDeps: {
      include: [
        'shelfmade',
        'react',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-dom',
        'react-dom/client',
      ],
      exclude: ['@'],
    },
    plugins: [
      shelfmadeBookStylesheets(root),
      react(),
      mdx({ remarkPlugins: [remarkFrontmatter, [remarkMdxFrontmatter, { name: 'frontmatter' }]] }),
    ],
  })

  installUnlinkSuppression(server)
  installRuntimeAssetReload(server, runtimeDir)
  await installBookStylesheetReload(server, root)

  server.middlewares.use((request, response, next) => {
    if (request.method !== 'GET' || (request.url !== '/' && request.url !== '/index.html')) {
      next()
      return
    }

    serveIndexPage(server, root, request.url).then(
      (html) => {
        response.setHeader('Content-Type', 'text/html')
        response.end(html)
      },
      (error: unknown) => next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  // Body-only SSR, for re-paginating a cached frame without reloading it
  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'GET' ? /^\/([^/]+)-preview-body$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    servePreviewBody(server, root, slug).then(
      (html) => {
        if (html === null) {
          response.statusCode = 404
          response.end('Not found')
          return
        }

        response.setHeader('Content-Type', 'text/html')
        response.setHeader('Cache-Control', 'no-store')
        response.end(html)
      },
      (error: unknown) => next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  // Fresh chapter snapshot, for the editor pane to re-sync after an external file edit
  server.middlewares.use((request, response, next) => {
    const match = request.method === 'GET' ? /^\/([^/]+)-chapters$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    serveChapters(server, root, slug).then(
      (json) => {
        if (json === null) {
          response.statusCode = 404
          response.end('Not found')
          return
        }

        response.setHeader('Content-Type', 'application/json')
        response.setHeader('Cache-Control', 'no-store')
        response.end(json)
      },
      (error: unknown) => next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  // Scriptless shell for the frame that only displays already-paginated content
  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'GET' ? /^\/([^/]+)-display-frame$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    serveDisplayFrame(server, root, slug).then(
      (html) => {
        if (html === null) {
          response.statusCode = 404
          response.end('Not found')
          return
        }

        response.setHeader('Content-Type', 'text/html')
        response.setHeader('Cache-Control', 'no-store')
        response.end(html)
      },
      (error: unknown) => next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match = request.method === 'GET' ? /^\/([^/]+)\.html$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined || slug === 'index') {
      next()
      return
    }

    serveBookPage(server, root, slug, request.url ?? `/${slug}.html`).then(
      (html) => {
        if (html === null) {
          response.statusCode = 404
          response.end('Not found')
          return
        }

        response.setHeader('Content-Type', 'text/html')
        response.end(html)
      },
      (error: unknown) => next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  // Flat path - renderDocument's relative hrefs only resolve one segment deep
  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'GET' ? /^\/([^/]+)-preview-frame$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    servePreviewFrame(server, root, slug).then(
      (html) => {
        if (html === null) {
          response.statusCode = 404
          response.end('Not found')
          return
        }

        response.setHeader('Content-Type', 'text/html')
        // Guard against a stale cached response
        response.setHeader('Cache-Control', 'no-store')
        response.end(html)
      },
      (error: unknown) => next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match = request.method === 'GET' ? /^\/shelfmade\/(.+)$/.exec(request.url ?? '') : null
    const [, assetPath] = match ?? []

    if (assetPath === undefined) {
      next()
      return
    }

    const path =
      assetPath === 'vendor/paged.polyfill.min.js'
        ? PAGED_POLYFILL
        : resolve(RUNTIME_DIR, assetPath)

    serveFile(path, response, next)
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'GET' ? /^\/books\/([^/]+)\/(.+)$/.exec(request.url ?? '') : null
    const [, slug, assetPath] = match ?? []

    if (slug === undefined || assetPath === undefined) {
      next()
      return
    }

    serveBookAsset(server, root, slug, assetPath, response, next).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'PUT'
        ? /^\/books\/([^/]+)\/chapters\/([^/]+)$/.exec(request.url ?? '')
        : null
    const [, slug, chapterSlug] = match ?? []

    if (slug === undefined || chapterSlug === undefined) {
      next()
      return
    }

    saveChapter(server, root, slug, chapterSlug, request, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  // Renders live editor content, decoupled from saveChapter's success or failure
  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'POST'
        ? /^\/books\/([^/]+)\/chapters\/([^/]+)\/preview$/.exec(request.url ?? '')
        : null
    const [, slug, chapterSlug] = match ?? []

    if (slug === undefined || chapterSlug === undefined) {
      next()
      return
    }

    previewChapter(server, root, slug, chapterSlug, request, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'DELETE'
        ? /^\/books\/([^/]+)\/chapters\/([^/]+)$/.exec(request.url ?? '')
        : null
    const [, slug, chapterSlug] = match ?? []

    if (slug === undefined || chapterSlug === undefined) {
      next()
      return
    }

    deleteChapter(server, root, slug, chapterSlug, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'PUT'
        ? /^\/books\/([^/]+)\/chapters\/([^/]+)\/order$/.exec(request.url ?? '')
        : null
    const [, slug, chapterSlug] = match ?? []

    if (slug === undefined || chapterSlug === undefined) {
      next()
      return
    }

    reorderChapter(server, root, slug, chapterSlug, request, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'PUT'
        ? /^\/books\/([^/]+)\/chapters\/([^/]+)\/title$/.exec(request.url ?? '')
        : null
    const [, slug, chapterSlug] = match ?? []

    if (slug === undefined || chapterSlug === undefined) {
      next()
      return
    }

    renameChapter(server, root, slug, chapterSlug, request, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'POST' ? /^\/books\/([^/]+)\/chapters$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    createChapter(server, root, slug, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    if (request.method !== 'POST' || request.url !== '/books') {
      next()
      return
    }

    createBook(root, request, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'PUT' ? /^\/books\/([^/]+)\/title$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    renameBook(server, root, slug, request, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  server.middlewares.use((request, response, next) => {
    const match = request.method === 'DELETE' ? /^\/books\/([^/]+)$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    deleteBook(server, root, slug, response).catch((error: unknown) =>
      next(error instanceof Error ? error : new Error(String(error))),
    )
  })

  await server.listen()
  server.printUrls()

  return server
}

// Function-form replace avoids values like "$1" being read as patterns
function fillTemplate(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce(
    (html, [token, value]) => html.replace(token, () => value),
    template,
  )
}

function serveFile(path: string, response: ServerResponse, next: () => void) {
  if (!existsSync(path)) {
    next()
    return
  }

  const contentType = MIME_TYPES[extname(path)]
  if (contentType) response.setHeader('Content-Type', contentType)
  // Guard against a stale cached response, same as the HTML-serving route
  response.setHeader('Cache-Control', 'no-store')
  createReadStream(path).pipe(response)
}

async function serveBookAsset(
  server: ViteDevServer,
  root: string,
  slug: string,
  assetPath: string,
  response: ServerResponse,
  next: () => void,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) {
    next()
    return
  }

  serveFile(resolve(book.dir, assetPath), response, next)
}

async function saveChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)
  const chapter = book?.chapters.find((candidate) => candidate.slug === chapterSlug)

  if (!chapter) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  const content = await readRequestBody(request)
  // Plain writeFileSync would recreate a concurrently-deleted file instead of failing
  if (
    !writeExistingFile(chapter.path, () => {
      writeFileSync(chapter.path, content, { flag: 'r+' })
      truncateSync(chapter.path, Buffer.byteLength(content))
    })
  ) {
    response.statusCode = 404
    response.end('Not found')
    return
  }
  response.statusCode = 204
  response.end()
}

async function previewChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const content = await readRequestBody(request)
  const html = await servePreviewBody(server, root, slug, { bookSlug: slug, chapterSlug, content })

  if (html === null) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  response.setHeader('Content-Type', 'text/html')
  response.setHeader('Cache-Control', 'no-store')
  response.end(html)
}

// Closes the delete-during-write race: the file may vanish between the earlier existence check and this write
export function writeExistingFile(path: string, write: () => void): boolean {
  try {
    write()
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function deleteChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)
  const chapter = book?.chapters.find((candidate) => candidate.slug === chapterSlug)

  if (!book || !chapter) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  const contentDir = dirname(chapter.path)
  const deleted = await withOrderLock(contentDir, async () => {
    // A concurrent delete of the same chapter may have already won the lock
    if (!writeExistingFile(chapter.path, () => unlinkSync(chapter.path))) return false

    // Front-run chokidar's async pickup so HMR invalidation can't race a later navigation
    server.watcher.emit('unlink', chapter.path)
    // Chokidar still detects the same unlink moments later; suppress that redundant repeat
    suppressedUnlinks.get(server)?.add(chapter.path)

    // Re-read inside the lock - a concurrent reorder/delete may have changed order since the snapshot above
    const freshChapters =
      (await resolveBooksViaVite(server, root)).find((candidate) => candidate.slug === slug)
        ?.chapters ?? []

    // This route only ever runs via the dev server, which always backfills order
    const remaining = freshChapters
      .filter((candidate) => candidate.slug !== chapterSlug)
      .sort((a, b) => a.order! - b.order!)

    remaining.forEach((candidate, index) => {
      const newOrder = index + 1
      if (candidate.order === newOrder) return
      writeFileSync(candidate.path, withOrder(readFileSync(candidate.path, 'utf-8'), newOrder))
    })
    return true
  })

  if (!deleted) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  await respondWithChapters(server, root, slug, response, 200)
}

async function reorderChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)
  const chapter = book?.chapters.find((candidate) => candidate.slug === chapterSlug)

  if (!book || !chapter) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  const targetOrder = Number(await readRequestBody(request))
  if (!Number.isInteger(targetOrder) || targetOrder < 1 || targetOrder > book.chapters.length) {
    response.statusCode = 400
    response.end('Invalid order')
    return
  }

  const contentDir = dirname(chapter.path)
  await withOrderLock(contentDir, async () => {
    // Re-read inside the lock - a concurrent reorder/delete may have changed order since the snapshot above
    const freshChapters =
      (await resolveBooksViaVite(server, root)).find((candidate) => candidate.slug === slug)
        ?.chapters ?? []

    // This route only ever runs via the dev server, which always backfills order
    const ordered = [...freshChapters].sort((a, b) => a.order! - b.order!)
    const fromIndex = ordered.findIndex((candidate) => candidate.slug === chapterSlug)
    // chapterSlug may no longer be present if a concurrent delete removed it; nothing to reorder then
    if (fromIndex === -1) return
    const moved = ordered.splice(fromIndex, 1)[0]!
    ordered.splice(targetOrder - 1, 0, moved)

    ordered.forEach((candidate, index) => {
      const newOrder = index + 1
      if (candidate.order === newOrder) return
      writeFileSync(candidate.path, withOrder(readFileSync(candidate.path, 'utf-8'), newOrder))
    })
  })

  await respondWithChapters(server, root, slug, response, 200)
}

const MAX_TITLE_LENGTH = 200

async function renameChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterSlug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)
  const chapter = book?.chapters.find((candidate) => candidate.slug === chapterSlug)

  if (!chapter) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  const title = (await readRequestBody(request)).trim()

  if (title === '') {
    response.statusCode = 400
    response.end('Title is required')
    return
  }
  if (title.length > MAX_TITLE_LENGTH) {
    response.statusCode = 400
    response.end(`Title must be ${MAX_TITLE_LENGTH} characters or fewer`)
    return
  }

  const renamed = writeExistingFile(chapter.path, () => {
    writeFileSync(chapter.path, withTitle(readFileSync(chapter.path, 'utf-8'), title))
  })
  if (!renamed) {
    response.statusCode = 404
    response.end('Not found')
    return
  }
  await respondWithChapters(server, root, slug, response, 200)
}

const DEFAULT_CHAPTER_TITLE = 'Untitled chapter'

async function createChapter(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  const contentDir = join(book.dir, 'content')

  await withOrderLock(contentDir, () => {
    const chapterSlug = `chapter-${nextChapterIndex(contentDir)}`
    const nextOrder = Math.max(0, ...book.chapters.map((candidate) => candidate.order ?? 0)) + 1
    const source = withTitle(withOrder('', nextOrder), DEFAULT_CHAPTER_TITLE)
    writeFileSync(join(contentDir, `${chapterSlug}.mdx`), source)
  })

  await respondWithChapters(server, root, slug, response, 201)
}

async function createBook(root: string, request: IncomingMessage, response: ServerResponse) {
  const title = (await readRequestBody(request)).trim()

  if (title === '') {
    response.statusCode = 400
    response.end('Title is required')
    return
  }
  if (title.length > MAX_TITLE_LENGTH) {
    response.statusCode = 400
    response.end(`Title must be ${MAX_TITLE_LENGTH} characters or fewer`)
    return
  }

  const booksDir = resolve(root, 'books')
  mkdirSync(booksDir, { recursive: true })

  // Opaque, not title-derived, so the slug stays valid if the title later changes
  const slug = createBookDir(booksDir, `book-${nextBookIndex(booksDir)}`)
  mkdirSync(join(booksDir, slug, 'content'))
  writeFileSync(join(booksDir, slug, 'book.json'), `${JSON.stringify({ title }, null, 2)}\n`)

  response.statusCode = 201
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ slug, title }))
}

async function renameBook(
  server: ViteDevServer,
  root: string,
  slug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  const title = (await readRequestBody(request)).trim()

  if (title === '') {
    response.statusCode = 400
    response.end('Title is required')
    return
  }
  if (title.length > MAX_TITLE_LENGTH) {
    response.statusCode = 400
    response.end(`Title must be ${MAX_TITLE_LENGTH} characters or fewer`)
    return
  }

  writeBookData(book.dir, { ...readBookData(book.dir), title })

  response.statusCode = 200
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ slug, title }))
}

async function deleteBook(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  rmSync(book.dir, { recursive: true, force: true })

  response.statusCode = 204
  response.end()
}

// mkdirSync doubles as the atomic uniqueness check, closing the race between checking and creating
export function createBookDir(booksDir: string, base: string): string {
  let slug = base
  let suffix = 2

  while (true) {
    // 'index' is reserved for the books listing route
    if (slug !== 'index') {
      try {
        mkdirSync(join(booksDir, slug))
        return slug
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    slug = `${base}-${suffix++}`
  }
}

// Remembers indices used per books dir so a deleted book's slug is never reused mid-process
const bookIndexHighWaterMarks = new Map<string, number>()

function nextBookIndex(booksDir: string): number {
  const indices = existsSync(booksDir)
    ? readdirSync(booksDir)
        .map((entry) => /^book-(\d+)$/.exec(entry)?.[1])
        .filter((digits): digits is string => digits !== undefined)
        .map(Number)
    : []

  const diskMax = indices.length > 0 ? Math.max(...indices) : 0
  const next = Math.max(diskMax, bookIndexHighWaterMarks.get(booksDir) ?? 0) + 1
  bookIndexHighWaterMarks.set(booksDir, next)
  return next
}

// Remembers indices used per content dir so a deleted chapter's path is never reused mid-process
const chapterIndexHighWaterMarks = new Map<string, number>()

// Only avoids colliding with other chapter-N files - unrelated to chapters named otherwise
function nextChapterIndex(contentDir: string): number {
  const indices = readdirSync(contentDir)
    .map((file) => /^chapter-(\d+)\.mdx$/.exec(file)?.[1])
    .filter((digits): digits is string => digits !== undefined)
    .map(Number)

  const diskMax = indices.length > 0 ? Math.max(...indices) : 0
  const next = Math.max(diskMax, chapterIndexHighWaterMarks.get(contentDir) ?? 0) + 1
  chapterIndexHighWaterMarks.set(contentDir, next)
  return next
}

function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf-8')))
    request.on('error', reject)
  })
}

// Re-reads from disk so the response reflects any order/title rewrites the mutation just made
async function respondWithChapters(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
  statusCode: number,
) {
  const json = await serveChapters(server, root, slug)
  response.statusCode = statusCode
  response.setHeader('Content-Type', 'application/json')
  response.end(json ?? '[]')
}

// Same shape as __SHELFMADE_CHAPTERS_JSON__ in serveBookPage, re-read fresh from disk
async function serveChapters(
  server: ViteDevServer,
  root: string,
  slug: string,
): Promise<string | null> {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) return null

  return JSON.stringify(book.chapters.map(({ slug, title, content }) => ({ slug, title, content })))
}

async function serveBookPage(server: ViteDevServer, root: string, slug: string, url: string) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) return null

  const { renderBookBody } = await server.ssrLoadModule(resolve(SRC_DIR, 'client/render-book.tsx'))
  const body = renderBookBody()
  const template = readFileSync(resolve(SRC_DIR, 'client/book.html'), 'utf-8')

  const html = fillTemplate(template, {
    __SHELFMADE_LANG__: book.lang,
    __SHELFMADE_TITLE__: book.documentTitle,
    __SHELFMADE_BOOK_ROOT__: body,
    __SHELFMADE_TOPBAR__: renderTopbar([{ label: 'Books', href: '/' }, { label: 'Visual Editor' }]),
    // path is the save route's write target - server-side only, never sent to the browser
    __SHELFMADE_CHAPTERS_JSON__: JSON.stringify(
      book.chapters.map(({ slug, title, content }) => ({ slug, title, content })),
    ),
    __SHELFMADE_SLUG_JSON__: JSON.stringify(slug),
    __SHELFMADE_DEBOUNCE_MS__: String(PREVIEW_REMOUNT_DEBOUNCE_MS),
    __SHELFMADE_EDITOR_SAVE_DEBOUNCE_MS__: String(EDITOR_SAVE_DEBOUNCE_MS),
    __SHELFMADE_EDITOR_PREVIEW_DEBOUNCE_MS__: String(EDITOR_PREVIEW_DEBOUNCE_MS),
    __SHELFMADE_HMR_SUPPRESS_MS__: String(HMR_REMOUNT_SUPPRESS_WINDOW_MS),
    __SHELFMADE_DEBUG_JSON__: JSON.stringify(process.env.DEBUG ?? ''),
    __SHELFMADE_ENTRY_URL__: `/@fs${resolve(SRC_DIR, 'client/book-page.tsx')}`,
  })

  // transformIndexHtml also injects Vite's HMR client, intercepted once remount logic lands
  return server.transformIndexHtml(url, html)
}

// Component styles load first so a book's own CSS can override them, matching render.tsx's build output
function resolveStylesheets(slug: string, dir: string, componentCss: string[]): string[] {
  const bookCss = readdirSync(dir)
    .filter((file) => file.endsWith('.css'))
    .sort()
    .map((file) => `books/${slug}/${file}`)

  return [...componentCss.map((path) => `/@fs${path}`), ...bookCss]
}

// Empty body - the client always fills it via repaginate()/servePreviewBody, never auto-pagination's output
async function servePreviewFrame(server: ViteDevServer, root: string, slug: string) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) return null

  const { documentTitle, lang, pageSize, dir, componentCss } = book
  const stylesheets = resolveStylesheets(slug, dir, componentCss)

  return renderDocument(
    { title: documentTitle, lang, pageSize, stylesheets, autoPaginate: false },
    '',
  )
}

// Same SSR as servePreviewFrame, minus the document shell
async function servePreviewBody(
  server: ViteDevServer,
  root: string,
  slug: string,
  chapterOverride?: ChapterOverride,
) {
  // Times chapter read + MDX compile/cache cost alone
  const resolveStart = performance.now()
  const books = await resolveBooksViaVite(server, root, chapterOverride)
  debug('resolve-books %dms', performance.now() - resolveStart)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) return null

  const { renderPreviewFrameBody } = await server.ssrLoadModule(
    resolve(SRC_DIR, 'client/render-preview-frame.tsx'),
  )
  return renderPreviewFrameBody(book.App)
}

// Scriptless shell - this frame only displays pages already paginated by the compute frame.
// Gets the dev-only zoom (preview-frame.css) since it's the one the user actually sees
async function serveDisplayFrame(server: ViteDevServer, root: string, slug: string) {
  const books = await resolveBooksViaVite(server, root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) return null

  const { documentTitle, lang, pageSize, dir, componentCss } = book
  const stylesheets = resolveStylesheets(slug, dir, componentCss)

  return renderDocument(
    {
      title: documentTitle,
      lang,
      pageSize,
      stylesheets,
      screenStylesheets: ['shelfmade/preview-frame.css'],
      includeScripts: false,
    },
    '',
  )
}

async function serveIndexPage(server: ViteDevServer, root: string, url: string) {
  const books = (await resolveBooksViaVite(server, root)).map(({ slug, title }) => ({
    slug,
    title,
  }))
  const { renderIndexBody } = await server.ssrLoadModule(
    resolve(SRC_DIR, 'client/render-index.tsx'),
  )
  const template = readFileSync(resolve(SRC_DIR, 'client/index.html'), 'utf-8')

  const html = fillTemplate(template, {
    __SHELFMADE_TOPBAR__: renderTopbar([{ label: 'Books' }]),
    __SHELFMADE_BOOKS_ROOT__: renderIndexBody(books),
    __SHELFMADE_BOOKS_JSON__: JSON.stringify(books),
    __SHELFMADE_ENTRY_URL__: `/@fs${resolve(SRC_DIR, 'client/index-page.tsx')}`,
  })

  return server.transformIndexHtml(url, html)
}
