import { type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { watch as watchFiles } from 'chokidar'

import { PAGED_POLYFILL, RUNTIME_DIR } from '@/engine/render'
import { PACKAGE_ROOT } from '@/package-root'
import { createBook, deleteBook, renameBook } from '@/server/editor/books'
import {
  createChapter,
  deleteChapter,
  renameChapter,
  reorderChapter,
  saveChapter,
} from '@/server/editor/chapters'
import { serveChapters, serveDisplayFrame, servePreviewFrame } from '@/server/pages'
import { installLiveSocket } from '@/server/live-socket'
import { serveBookAsset, serveFile } from '@/server/static'
import { installChapterContentReload, installUnlinkSuppression } from '@/server/watch'

export type Middleware = (
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
) => void

// Chains middlewares, falling through to the caller's own next() if none match
export const compose =
  (middlewares: Middleware[]): Middleware =>
  (request, response, next) => {
    let index = 0
    const run = () => {
      const middleware = middlewares[index++]
      if (!middleware) {
        next()
        return
      }
      middleware(request, response, run)
    }
    run()
  }

const onError = (next: (error?: unknown) => void) => (error: unknown) =>
  next(error instanceof Error ? error : new Error(String(error)))

// Shared shape for GET routes that resolve a slug to body-or-404 content
const contentRoute =
  (
    pattern: RegExp,
    contentType: string,
    cacheControl: string,
    handler: (slug: string) => Promise<string | null>,
  ): Middleware =>
  (request, response, next) => {
    const match = request.method === 'GET' ? pattern.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    handler(slug).then((body) => {
      if (body === null) {
        response.statusCode = 404
        response.end('Not found')
        return
      }

      response.setHeader('Content-Type', contentType)
      response.setHeader('Cache-Control', cacheControl)
      response.end(body)
    }, onError(next))
  }

// Params cast is safe since every pattern here uses fixed, non-optional capture groups
const route =
  <Params extends string[]>(
    method: string,
    pattern: RegExp,
    handler: (params: Params, request: IncomingMessage, response: ServerResponse) => Promise<void>,
  ): Middleware =>
  (request, response, next) => {
    const match = request.method === method ? pattern.exec(request.url ?? '') : null

    if (match === null) {
      next()
      return
    }

    handler(match.slice(1) as Params, request, response).catch(onError(next))
  }

export interface App {
  // Falls through to next() on an unmatched route, so Vite still gets a chance to handle it
  handle: Middleware
  close: () => Promise<void>
}

// Owns everything shared by dev and serve; only the Chrome-specific page routes live elsewhere
export function createApp(root: string, httpServer: HttpServer, mode: 'dev' | 'serve'): App {
  const contentWatcher = watchFiles([], { ignoreInitial: true })
  installUnlinkSuppression(contentWatcher)
  installChapterContentReload(contentWatcher, root, httpServer)
  installLiveSocket(httpServer)

  const middlewares: Middleware[] = [
    // Fresh chapter snapshot, for the editor pane to re-sync after an external file edit
    contentRoute(/^\/([^/]+)-chapters$/, 'application/json', 'no-store', (slug) =>
      serveChapters(root, slug),
    ),

    // Scriptless shell for the frame that only displays already-paginated content
    contentRoute(/^\/([^/]+)-display-frame$/, 'text/html', 'no-store', (slug) =>
      serveDisplayFrame(root, slug),
    ),

    // Flat path since renderDocument's relative hrefs only resolve one segment deep
    contentRoute(/^\/([^/]+)-preview-frame$/, 'text/html', 'no-store', (slug) =>
      servePreviewFrame(root, slug),
    ),

    // Static asset routes
    (request, response, next) => {
      // Strip the cache-busting query string a runtime CSS reload appends to the href
      const pathname = (request.url ?? '').split('?')[0] ?? ''
      const match = request.method === 'GET' ? /^\/shelfmade\/(.+)$/.exec(pathname) : null
      const [, assetPath] = match ?? []

      if (assetPath === undefined) {
        next()
        return
      }

      const path =
        assetPath === 'vendor/paged.polyfill.min.js'
          ? PAGED_POLYFILL
          : resolve(RUNTIME_DIR, assetPath)

      // serve ships these fixed for the process's lifetime; only dev live-swaps them via runtime-css-reload.ts
      serveFile(path, response, next, mode === 'serve' ? 'public, max-age=3600' : 'no-store')
    },

    // Pre-built chrome assets shipped with the package; dev serves its entry from source instead
    (request, response, next) => {
      const match = request.method === 'GET' ? /^\/assets\/(.+)$/.exec(request.url ?? '') : null
      const [, assetPath] = match ?? []

      if (assetPath === undefined) {
        next()
        return
      }

      // Filenames are content-hashed by the chrome build, so a stale cache can never serve wrong content
      serveFile(
        resolve(PACKAGE_ROOT, 'dist/client/assets', assetPath),
        response,
        next,
        'public, max-age=31536000, immutable',
      )
    },

    // A book project's own component CSS, requested by absolute path; pagedjs's Polisher XHRs this as raw CSS
    (request, response, next) => {
      const match = request.method === 'GET' ? /^\/@fs\/(.+\.css)$/.exec(request.url ?? '') : null
      const [, cssPath] = match ?? []

      if (cssPath === undefined) {
        next()
        return
      }

      serveFile(`/${cssPath}`, response, next)
    },

    (request, response, next) => {
      const match =
        request.method === 'GET' ? /^\/books\/([^/]+)\/(.+)$/.exec(request.url ?? '') : null
      const [, slug, assetPath] = match ?? []

      if (slug === undefined || assetPath === undefined) {
        next()
        return
      }

      serveBookAsset(root, slug, assetPath, response, next).catch(onError(next))
    },

    // Chapter routes
    route('POST', /^\/books\/([^/]+)\/chapters$/, ([slug]: [string], _request, response) =>
      createChapter(root, slug, response),
    ),

    route(
      'PUT',
      /^\/books\/([^/]+)\/chapters\/([^/]+)$/,
      ([slug, chapterSlug]: [string, string], request, response) =>
        saveChapter(contentWatcher, root, slug, chapterSlug, request, response),
    ),

    route(
      'PUT',
      /^\/books\/([^/]+)\/chapters\/([^/]+)\/title$/,
      ([slug, chapterSlug]: [string, string], request, response) =>
        renameChapter(root, slug, chapterSlug, request, response),
    ),

    route(
      'PUT',
      /^\/books\/([^/]+)\/chapters\/([^/]+)\/order$/,
      ([slug, chapterSlug]: [string, string], request, response) =>
        reorderChapter(root, slug, chapterSlug, request, response),
    ),

    route(
      'DELETE',
      /^\/books\/([^/]+)\/chapters\/([^/]+)$/,
      ([slug, chapterSlug]: [string, string], _request, response) =>
        deleteChapter(contentWatcher, root, slug, chapterSlug, response),
    ),

    // Book routes
    route('POST', /^\/books$/, (_params: [], request, response) =>
      createBook(root, request, response),
    ),

    route('PUT', /^\/books\/([^/]+)\/title$/, ([slug]: [string], request, response) =>
      renameBook(root, slug, request, response),
    ),

    route('DELETE', /^\/books\/([^/]+)$/, ([slug]: [string], _request, response) =>
      deleteBook(root, slug, response),
    ),
  ]

  return {
    handle: compose(middlewares),
    close: () => contentWatcher.close(),
  }
}
