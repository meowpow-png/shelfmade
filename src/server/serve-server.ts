import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { PACKAGE_ROOT } from '@/package-root'
import { compose, createApp, type Middleware } from '@/server/app'
import { previewChapter } from '@/server/editor/chapters'
import {
  type Chrome,
  type ChromeEntry,
  serveBookPage,
  serveIndexPage,
  servePreviewBody,
} from '@/server/pages'

const MANIFEST_PATH = resolve(PACKAGE_ROOT, 'dist/client/.vite/manifest.json')

const onError = (next: (error?: unknown) => void) => (error: unknown) =>
  next(error instanceof Error ? error : new Error(String(error)))

function loadChrome(): Chrome {
  let manifest: Record<string, { file: string }>
  try {
    manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'))
  } catch {
    throw new Error(`Chrome bundle not found at ${MANIFEST_PATH} — run "npm run build" first`)
  }

  return {
    entryUrl: (entry: ChromeEntry) => {
      const key = `src/client/${entry}.tsx`
      const file = manifest[key]?.file
      if (!file) throw new Error(`Chrome manifest is missing entry "${key}"`)
      return `/${file}`
    },
    // No HMR client to inject; the chrome bundle is already final
    transformHtml: (_url, html) => Promise.resolve(html),
  }
}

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

export async function startServeServer(root: string, port: number) {
  const chrome = loadChrome()
  const httpServer = createHttpServer()
  const app = createApp(root, httpServer, 'serve')

  const pages = compose([
    (request, response, next) => {
      if (request.method !== 'GET' || (request.url !== '/' && request.url !== '/index.html')) {
        next()
        return
      }

      serveIndexPage(chrome, root, request.url).then((html) => {
        response.setHeader('Content-Type', 'text/html')
        response.setHeader('Cache-Control', 'no-store')
        response.end(html)
      }, onError(next))
    },

    // Body-only SSR, for re-paginating a cached frame without reloading it
    contentRoute(/^\/([^/]+)-preview-body$/, 'text/html', 'no-store', (slug) =>
      servePreviewBody(root, slug),
    ),

    (request, response, next) => {
      const match = request.method === 'GET' ? /^\/([^/]+)\.html$/.exec(request.url ?? '') : null
      const [, slug] = match ?? []

      if (slug === undefined || slug === 'index') {
        next()
        return
      }

      serveBookPage(chrome, root, slug, request.url ?? `/${slug}.html`).then((html) => {
        if (html === null) {
          response.statusCode = 404
          response.end('Not found')
          return
        }

        response.setHeader('Content-Type', 'text/html')
        response.setHeader('Cache-Control', 'no-store')
        response.end(html)
      }, onError(next))
    },

    // Renders live editor content, decoupled from saveChapter's success or failure
    route(
      'POST',
      /^\/books\/([^/]+)\/chapters\/([^/]+)\/preview$/,
      ([slug, chapterSlug]: [string, string], request, response) =>
        previewChapter(root, slug, chapterSlug, request, response),
    ),
  ])

  // App routes run first, then the page routes above, then 404
  httpServer.on('request', (request, response) =>
    app.handle(request, response, () =>
      pages(request, response, () => {
        response.statusCode = 404
        response.end('Not found')
      }),
    ),
  )

  await new Promise<void>((resolveListen) => httpServer.listen(port, '127.0.0.1', resolveListen))
  console.log(`  ➜  Local:   http://127.0.0.1:${port}/`)

  return {
    close: async () => {
      await app.close()
      await new Promise<void>((resolveClose) => httpServer.close(() => resolveClose()))
    },
  }
}
