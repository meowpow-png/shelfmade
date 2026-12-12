import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { resolve } from 'node:path'
import mdx from '@mdx-js/rollup'
import react from '@vitejs/plugin-react'
import remarkFrontmatter from 'remark-frontmatter'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'
import { createServer, type ViteDevServer } from 'vite'

import { RUNTIME_DIR } from '@/engine/render'
import { PACKAGE_ROOT } from '@/package-root'
import { createApp } from '@/server/app'
import { previewChapter } from '@/server/editor/chapters'
import {
  type Chrome,
  type ChromeEntry,
  serveBookPage,
  serveIndexPage,
  servePreviewBody,
} from '@/server/pages'
import { installBookStylesheetReload, installRuntimeAssetReload } from '@/server/watch'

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
  const httpServer = createHttpServer()

  const server = await createServer({
    root,
    // No index.html/SPA entry yet; routes are added below
    appType: 'custom',
    server: {
      middlewareMode: { server: httpServer },
      // Binds HMR's websocket to the app server; without this Vite opens its own on a fixed default port
      hmr: { server: httpServer },
      fs: { allow: [root, PACKAGE_ROOT] },
    },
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
      react(),
      mdx({ remarkPlugins: [remarkFrontmatter, [remarkMdxFrontmatter, { name: 'frontmatter' }]] }),
    ],
  })

  installRuntimeAssetReload(server, runtimeDir)
  await installBookStylesheetReload(server, root)

  const app = createApp(root, httpServer, 'dev')

  // Entry served straight from source so editing a chrome component HMRs instead of rebuilding
  const chrome: Chrome = {
    entryUrl: (entry: ChromeEntry) => `/@fs${resolve(SRC_DIR, `client/${entry}.tsx`)}`,
    // Also injects Vite's HMR client, intercepted once remount logic lands
    transformHtml: (url, html) => server.transformIndexHtml(url, html),
  }

  // These two still need Vite's transformIndexHtml
  server.middlewares.use((request, response, next) => {
    if (request.method !== 'GET' || (request.url !== '/' && request.url !== '/index.html')) {
      next()
      return
    }

    serveIndexPage(chrome, root, request.url).then((html) => {
      response.setHeader('Content-Type', 'text/html')
      response.setHeader('Cache-Control', 'no-store')
      response.end(html)
    }, onError(next))
  })

  // Body-only SSR, for re-paginating a cached frame without reloading it
  contentRoute(server, /^\/([^/]+)-preview-body$/, 'text/html', 'no-store', (slug) =>
    servePreviewBody(root, slug),
  )

  server.middlewares.use((request, response, next) => {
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
  })

  // Renders live editor content, decoupled from saveChapter's success or failure
  route(
    server,
    'POST',
    /^\/books\/([^/]+)\/chapters\/([^/]+)\/preview$/,
    ([slug, chapterSlug]: [string, string], request, response) =>
      previewChapter(root, slug, chapterSlug, request, response),
  )

  // The app server's routes run first; anything unclaimed falls through to Vite (chrome + the two routes above)
  httpServer.on('request', (request, response) =>
    app.handle(request, response, () => server.middlewares(request, response)),
  )

  await new Promise<void>((resolveListen) => httpServer.listen(port, '127.0.0.1', resolveListen))
  console.log(`  ➜  Local:   http://127.0.0.1:${port}/`)

  // vite.close() doesn't close httpServer or app's own watcher since it never owned either
  const closeVite = server.close.bind(server)
  server.close = async () => {
    await closeVite()
    await app.close()
    await new Promise<void>((resolveClose) => httpServer.close(() => resolveClose()))
  }

  return server
}
