import { type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import mdx from '@mdx-js/rollup'
import react from '@vitejs/plugin-react'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'
import { createServer, type ViteDevServer } from 'vite'

import { PAGED_POLYFILL, RUNTIME_DIR } from '@/engine/render'
import { PACKAGE_ROOT } from '@/package-root'
import { createBook, deleteBook, renameBook } from '@/server/editor/books'
import {
  createChapter,
  deleteChapter,
  previewChapter,
  renameChapter,
  reorderChapter,
  saveChapter,
} from '@/server/editor/chapters'
import {
  serveBookPage,
  serveChapters,
  serveDisplayFrame,
  serveIndexPage,
  servePreviewBody,
  servePreviewFrame,
} from '@/server/pages'
import { installLiveSocket } from '@/server/live-socket'
import { serveBookAsset, serveFile, shelfmadeBookStylesheets } from '@/server/static'
import {
  installBookStylesheetReload,
  installChapterContentReload,
  installRuntimeAssetReload,
  installUnlinkSuppression,
} from '@/server/watch'

const SRC_DIR = resolve(PACKAGE_ROOT, 'src')

const onError = (next: (error?: unknown) => void) => (error: unknown) =>
  next(error instanceof Error ? error : new Error(String(error)))

// Shared shape for GET routes that resolve a slug to body-or-404 content
const contentRoute = (
  server: ViteDevServer,
  pattern: RegExp,
  contentType: string,
  cacheControl: string,
  handler: (slug: string) => Promise<string | null>,
) =>
  server.middlewares.use((request, response, next) => {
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
  })

// Params cast is safe since every pattern here uses fixed, non-optional capture groups
const route = <Params extends string[]>(
  server: ViteDevServer,
  method: string,
  pattern: RegExp,
  handler: (params: Params, request: IncomingMessage, response: ServerResponse) => Promise<void>,
) =>
  server.middlewares.use((request, response, next) => {
    const match = request.method === method ? pattern.exec(request.url ?? '') : null

    if (match === null) {
      next()
      return
    }

    handler(match.slice(1) as Params, request, response).catch(onError(next))
  })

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
    // Same linked-package issue for the browser: forces pre-bundling so shelfmade's CJS named exports resolve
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
  installLiveSocket(server)
  installRuntimeAssetReload(server, runtimeDir)
  installChapterContentReload(server, root)
  await installBookStylesheetReload(server, root)

  // Page routes
  server.middlewares.use((request, response, next) => {
    if (request.method !== 'GET' || (request.url !== '/' && request.url !== '/index.html')) {
      next()
      return
    }

    serveIndexPage(server, root, request.url).then((html) => {
      response.setHeader('Content-Type', 'text/html')
      response.end(html)
    }, onError(next))
  })

  // Body-only SSR, for re-paginating a cached frame without reloading it
  contentRoute(server, /^\/([^/]+)-preview-body$/, 'text/html', 'no-store', (slug) =>
    servePreviewBody(server, root, slug),
  )

  // Fresh chapter snapshot, for the editor pane to re-sync after an external file edit
  contentRoute(server, /^\/([^/]+)-chapters$/, 'application/json', 'no-store', (slug) =>
    serveChapters(server, root, slug),
  )

  // Scriptless shell for the frame that only displays already-paginated content
  contentRoute(server, /^\/([^/]+)-display-frame$/, 'text/html', 'no-store', (slug) =>
    serveDisplayFrame(server, root, slug),
  )

  server.middlewares.use((request, response, next) => {
    const match = request.method === 'GET' ? /^\/([^/]+)\.html$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined || slug === 'index') {
      next()
      return
    }

    serveBookPage(server, root, slug, request.url ?? `/${slug}.html`).then((html) => {
      if (html === null) {
        response.statusCode = 404
        response.end('Not found')
        return
      }

      response.setHeader('Content-Type', 'text/html')
      response.end(html)
    }, onError(next))
  })

  // Flat path since renderDocument's relative hrefs only resolve one segment deep
  contentRoute(server, /^\/([^/]+)-preview-frame$/, 'text/html', 'no-store', (slug) =>
    servePreviewFrame(server, root, slug),
  )

  // Static asset routes
  server.middlewares.use((request, response, next) => {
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

    serveBookAsset(server, root, slug, assetPath, response, next).catch(onError(next))
  })

  // Chapter routes
  route(server, 'POST', /^\/books\/([^/]+)\/chapters$/, ([slug]: [string], _request, response) =>
    createChapter(server, root, slug, response),
  )

  route(
    server,
    'PUT',
    /^\/books\/([^/]+)\/chapters\/([^/]+)$/,
    ([slug, chapterSlug]: [string, string], request, response) =>
      saveChapter(server, root, slug, chapterSlug, request, response),
  )

  // Renders live editor content, decoupled from saveChapter's success or failure
  route(
    server,
    'POST',
    /^\/books\/([^/]+)\/chapters\/([^/]+)\/preview$/,
    ([slug, chapterSlug]: [string, string], request, response) =>
      previewChapter(server, root, slug, chapterSlug, request, response),
  )

  route(
    server,
    'PUT',
    /^\/books\/([^/]+)\/chapters\/([^/]+)\/title$/,
    ([slug, chapterSlug]: [string, string], request, response) =>
      renameChapter(server, root, slug, chapterSlug, request, response),
  )

  route(
    server,
    'PUT',
    /^\/books\/([^/]+)\/chapters\/([^/]+)\/order$/,
    ([slug, chapterSlug]: [string, string], request, response) =>
      reorderChapter(server, root, slug, chapterSlug, request, response),
  )

  route(
    server,
    'DELETE',
    /^\/books\/([^/]+)\/chapters\/([^/]+)$/,
    ([slug, chapterSlug]: [string, string], _request, response) =>
      deleteChapter(server, root, slug, chapterSlug, response),
  )

  // Book routes
  route(server, 'POST', /^\/books$/, (_params: [], request, response) =>
    createBook(root, request, response),
  )

  route(server, 'PUT', /^\/books\/([^/]+)\/title$/, ([slug]: [string], request, response) =>
    renameBook(server, root, slug, request, response),
  )

  route(server, 'DELETE', /^\/books\/([^/]+)$/, ([slug]: [string], _request, response) =>
    deleteBook(server, root, slug, response),
  )

  await server.listen()
  server.printUrls()

  return server
}
