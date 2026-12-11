import { createReadStream, existsSync } from 'node:fs'
import { type ServerResponse } from 'node:http'
import { extname, resolve } from 'node:path'
import { type Plugin } from 'vite'

import { resolveBooksForServer } from '@/engine/books'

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
  root: string,
  slug: string,
  assetPath: string,
  response: ServerResponse,
  next: () => void,
) {
  const books = await resolveBooksForServer(root)
  const book = books.find((candidate) => candidate.slug === slug)

  if (!book) {
    next()
    return
  }

  serveFile(resolve(book.dir, assetPath), response, next)
}

// pagedjs's Polisher XHRs this as raw CSS, but Vite's /@fs/ passthrough would otherwise transform it as a JS module
export function shelfmadeBookStylesheets(): Plugin {
  return {
    name: 'shelfmade-book-stylesheets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const fsMatch =
          request.method === 'GET' ? /^\/@fs\/(.+\.css)$/.exec(request.url ?? '') : null
        if (!fsMatch) {
          next()
          return
        }

        serveFile(`/${fsMatch[1]}`, response, next)
      })
    },
  }
}
