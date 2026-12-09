import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import { type ViteDevServer } from 'vite'

import { readBookData, writeBookData } from '@/engine/books'
import { readValidTitle, requireBook } from '@/server/editor/shared'

export async function createBook(root: string, request: IncomingMessage, response: ServerResponse) {
  const title = await readValidTitle(request, response)
  if (title === null) return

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

export async function renameBook(
  server: ViteDevServer,
  root: string,
  slug: string,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const book = await requireBook(server, root, slug, response)
  if (!book) return

  const title = await readValidTitle(request, response)
  if (title === null) return

  writeBookData(book.dir, { ...readBookData(book.dir), title })

  response.statusCode = 200
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ slug, title }))
}

export async function deleteBook(
  server: ViteDevServer,
  root: string,
  slug: string,
  response: ServerResponse,
) {
  const book = await requireBook(server, root, slug, response)
  if (!book) return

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
