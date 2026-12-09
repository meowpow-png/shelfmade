import { resolve } from 'node:path'
import mdx from '@mdx-js/rollup'
import react from '@vitejs/plugin-react'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'
import { createServer, type ViteDevServer } from 'vite'

import { PAGED_POLYFILL, RUNTIME_DIR } from '@/engine/render'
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
import { serveBookAsset, serveFile, shelfmadeBookStylesheets } from '@/server/static'
import {
  installBookStylesheetReload,
  installRuntimeAssetReload,
  installUnlinkSuppression,
} from '@/server/watch'

// src/ next to dist/ when built, or this package's own src/ in dev
const SRC_DIR = resolve(__dirname, '../../src')
const PACKAGE_ROOT = resolve(__dirname, '../..')

const onError = (next: (error?: unknown) => void) => (error: unknown) =>
  next(error instanceof Error ? error : new Error(String(error)))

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
  installRuntimeAssetReload(server, runtimeDir)
  await installBookStylesheetReload(server, root)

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
  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'GET' ? /^\/([^/]+)-preview-body$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    servePreviewBody(server, root, slug).then((html) => {
      if (html === null) {
        response.statusCode = 404
        response.end('Not found')
        return
      }

      response.setHeader('Content-Type', 'text/html')
      response.setHeader('Cache-Control', 'no-store')
      response.end(html)
    }, onError(next))
  })

  // Fresh chapter snapshot, for the editor pane to re-sync after an external file edit
  server.middlewares.use((request, response, next) => {
    const match = request.method === 'GET' ? /^\/([^/]+)-chapters$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    serveChapters(server, root, slug).then((json) => {
      if (json === null) {
        response.statusCode = 404
        response.end('Not found')
        return
      }

      response.setHeader('Content-Type', 'application/json')
      response.setHeader('Cache-Control', 'no-store')
      response.end(json)
    }, onError(next))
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

    serveDisplayFrame(server, root, slug).then((html) => {
      if (html === null) {
        response.statusCode = 404
        response.end('Not found')
        return
      }

      response.setHeader('Content-Type', 'text/html')
      response.setHeader('Cache-Control', 'no-store')
      response.end(html)
    }, onError(next))
  })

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
  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'GET' ? /^\/([^/]+)-preview-frame$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    servePreviewFrame(server, root, slug).then((html) => {
      if (html === null) {
        response.statusCode = 404
        response.end('Not found')
        return
      }

      response.setHeader('Content-Type', 'text/html')
      // Guard against a stale cached response
      response.setHeader('Cache-Control', 'no-store')
      response.end(html)
    }, onError(next))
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

    serveBookAsset(server, root, slug, assetPath, response, next).catch(onError(next))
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

    saveChapter(server, root, slug, chapterSlug, request, response).catch(onError(next))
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

    previewChapter(server, root, slug, chapterSlug, request, response).catch(onError(next))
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

    deleteChapter(server, root, slug, chapterSlug, response).catch(onError(next))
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

    reorderChapter(server, root, slug, chapterSlug, request, response).catch(onError(next))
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

    renameChapter(server, root, slug, chapterSlug, request, response).catch(onError(next))
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'POST' ? /^\/books\/([^/]+)\/chapters$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    createChapter(server, root, slug, response).catch(onError(next))
  })

  server.middlewares.use((request, response, next) => {
    if (request.method !== 'POST' || request.url !== '/books') {
      next()
      return
    }

    createBook(root, request, response).catch(onError(next))
  })

  server.middlewares.use((request, response, next) => {
    const match =
      request.method === 'PUT' ? /^\/books\/([^/]+)\/title$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    renameBook(server, root, slug, request, response).catch(onError(next))
  })

  server.middlewares.use((request, response, next) => {
    const match = request.method === 'DELETE' ? /^\/books\/([^/]+)$/.exec(request.url ?? '') : null
    const [, slug] = match ?? []

    if (slug === undefined) {
      next()
      return
    }

    deleteBook(server, root, slug, response).catch(onError(next))
  })

  await server.listen()
  server.printUrls()

  return server
}
