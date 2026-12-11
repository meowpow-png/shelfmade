import { createReadStream, existsSync } from 'node:fs'
import { type ServerResponse } from 'node:http'
import { extname, resolve } from 'node:path'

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

export function serveFile(
  path: string,
  response: ServerResponse,
  next: () => void,
  // Guard against a stale cached response, same as the HTML-serving route
  cacheControl = 'no-store',
) {
  if (!existsSync(path)) {
    next()
    return
  }

  const contentType = MIME_TYPES[extname(path)]
  if (contentType) response.setHeader('Content-Type', contentType)
  response.setHeader('Cache-Control', cacheControl)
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
