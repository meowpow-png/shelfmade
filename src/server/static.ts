import { createReadStream, existsSync } from 'node:fs'
import { type ServerResponse } from 'node:http'
import { extname, resolve } from 'node:path'
import { type Plugin, type ViteDevServer } from 'vite'

import { resolveBooksViaVite } from '@/engine/books'
import { RUNTIME_DIR } from '@/engine/render'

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

export function serveFile(path: string, response: ServerResponse, next: () => void) {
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

export async function serveBookAsset(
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

// pagedjs's Polisher fetches book CSS via plain XHR, which Vite would otherwise serve as a JS module
export function shelfmadeBookStylesheets(root: string): Plugin {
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
        if (fsMatch && !resolve(`/${fsMatch[1]}`).startsWith(RUNTIME_DIR)) {
          serveFile(`/${fsMatch[1]}`, response, next)
          return
        }

        next()
      })
    },
  }
}
